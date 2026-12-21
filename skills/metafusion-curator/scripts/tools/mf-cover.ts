#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { configuredOrigin, putCoverBytes, request } from "../metafusion-api.ts";

// 按实际文件头识别位图。服务端在 complete 时独立验证内容。
function imageType(bytes: Buffer) {
  const head = bytes.toString("latin1", 0, 12);
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (/^GIF8[79]a/.test(head)) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  if (/^ftypavi[fs]$/.test(head.slice(4))) return "image/avif";
  throw new Error("unsupported_cover_image");
}

export async function uploadCover(file: string, apply = false) {
  const bytes = await readFile(file);
  const mime = imageType(bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const metadata = { file_name: basename(file), file_size: bytes.length, mime_type: mime, sha256_hash: sha };
  if (!apply) return { ok: true, outcome: "preview", ...metadata };
  const origin = configuredOrigin();
  const init = await request("/api/storage/upload/initiate", { method: "POST",
    body: { ...metadata, part_count: 1, binding_role: "cover_image" } });
  const failed = (step: string, status: number, id?: string) => ({
    ok: false, step, status, asset_id: id, outcome: !status || status >= 500 || status < 300 ? "unknown" : "rejected",
  });
  if (init.status !== 200) return failed("initiate", init.status);
  const upload = init.body;
  const id = upload?.asset_id;
  if (typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))
    return failed("initiate", init.status);
  if (typeof upload.is_instant_upload !== "boolean") return failed("initiate", init.status, id);
  let asset = upload.asset;
  // 秒传已经返回完成资产。对未知结果只报告发生在哪一步，不重试写请求。
  if (!upload.is_instant_upload) {
    let status: number;
    try { status = await putCoverBytes(id, upload, bytes, mime); }
    catch { return failed("transfer", 0, id); }
    if (status < 200 || status >= 300) return failed("transfer", status, id);
    const result = await request("/api/storage/upload/complete", { method: "POST",
      body: { asset_id: id, ...(upload.upload_id ? { upload_id: upload.upload_id } : {}) } });
    if (result.status !== 200) return failed("complete", result.status, id);
    asset = result.body?.asset;
  }
  if (asset?.id !== id || asset.status !== "complete" || asset.hash_verified !== true ||
      asset.sha256 !== sha || asset.size_bytes !== bytes.length || asset.blocked || asset.reclaim_token)
    return failed("verify", 200, id);
  return { ok: true, outcome: upload.is_instant_upload ? "reused" : "uploaded",
    picture: { asset_id: id, url: `${origin}/api/storage/assets/${id}/content`, role: "cover_art" } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const usage = "node mf-cover.ts --file IMAGE [--apply]  默认仅检查文件；--apply 上传并返回 picture，不修改目录。";
  try {
    const { values } = parseArgs({ options: {
      file: { type: "string" }, apply: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) console.log(usage);
    else {
      if (!values.file) throw new Error(usage);
      const result = await uploadCover(values.file, values.apply);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, reason: error.message }));
    process.exitCode = 1;
  }
}
