import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadCover } from "./mf-cover.ts";

const base = "https://catalog.example";
const id = "10000000-0000-0000-0000-000000000001";
const stream = `/api/storage/upload/stream/${id}`;
const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
const asset = { id, status: "complete", hash_verified: true, size_bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex") };

// 使用隔离的测试地址和假凭据，绝不请求真实存储。
function fixture(t, init = {}, completed = asset, status = 200) {
  const dir = mkdtempSync(join(tmpdir(), "mf-cover-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "picture.png");
  writeFileSync(file, bytes);
  process.env.MF_BASE = base;
  process.env.MF_PAT = "test-only-token";
  process.env.MF_CREDENTIALS = join(dir, "unused.json");
  const calls: any[] = [];
  t.mock.method(globalThis, "fetch", async (target, options) => {
    calls.push({ url: String(target), method: options.method, headers: new Headers(options.headers),
      redirect: options.redirect, body: options.method === "PUT" ? options.body : JSON.parse(options.body) });
    if (options.method === "PUT") return new Response(null, { status });
    if (String(target).endsWith("/initiate"))
      return Response.json({ asset_id: id, is_instant_upload: false, ...init });
    return Response.json({ asset: completed });
  });
  return { file, calls };
}

test("cover dry run checks bytes offline and rejects unsupported input", async t => {
  const { file, calls } = fixture(t);
  assert.equal((await uploadCover(file)).mime_type, "image/png");
  writeFileSync(file, "<html>not a cover</html>");
  await assert.rejects(uploadCover(file, true), /unsupported_cover_image/);
  assert.equal(calls.length, 0);
});

test("relative stream uses the instance and platform auth, then verifies complete", async t => {
  const { file, calls } = fixture(t, { direct_upload_url: stream });
  const result = await uploadCover(file, true);
  assert.deepEqual(result.picture, { asset_id: id, url: base + "/api/storage/assets/" + id + "/content", role: "cover_art" });
  assert.deepEqual(calls.map(c => c.method), ["POST", "PUT", "POST"]);
  assert.deepEqual(calls[0].body, { file_name: "picture.png", file_size: bytes.length, mime_type: "image/png",
    sha256_hash: asset.sha256, binding_role: "cover_image", part_count: 1 });
  assert.equal(calls[1].url, base + stream);
  assert.equal(calls[1].headers.get("content-type"), "image/png");
  assert.deepEqual(calls[1].body, bytes);
  assert.ok(calls.every(c => c.headers.get("authorization") === "Bearer test-only-token" && c.redirect === "manual"));
  assert.deepEqual(calls[2].body, { asset_id: id });
});

test("presigned upload never sends the platform credential or returns the signed URL", async t => {
  const {file, calls} = fixture(t, { presigned_urls: ["https://objects.example/file?signature=private"], upload_id: "upload" });
  const result = await uploadCover(file, true);
  assert.ok(result.ok);
  assert.equal(calls[1].headers.has("authorization"), false);
  assert.equal(calls[1].redirect, "manual");
  assert.equal(calls[1].headers.has("cookie"), false);
  assert.deepEqual(calls[2].body, { asset_id: id, upload_id: "upload" });
  assert.doesNotMatch(JSON.stringify(result), /private|test-only-token/);
});

test("a verified instant result needs no further write", async t => {
  const {file, calls} = fixture(t, { is_instant_upload: true, asset });
  assert.equal((await uploadCover(file, true)).outcome, "reused");
  assert.equal(calls.length, 1);
});

test("reject an off-site direct URL before sending any bytes", async t => {
  const {file, calls} = fixture(t, { direct_upload_url: "//other.example" + stream });
  assert.equal((await uploadCover(file, true)).ok, false);
  assert.equal(calls.length, 1);
});

test("failed transfers stop before complete, without replaying writes", async t => {
  const {file, calls} = fixture(t, { direct_upload_url: stream }, asset, 503);
  assert.deepEqual(await uploadCover(file, true), { ok: false, outcome: "unknown", asset_id: id, step: "transfer", status: 503 });
  assert.equal(calls.length, 2);
});

test("unverified bytes are never returned as a catalog picture", async t => {
  const {file} = fixture(t, {}, { ...asset, hash_verified: false });
  const result = await uploadCover(file, true);
  assert.equal(result.ok, false);
  assert.equal(result.asset_id, id);
  assert.equal(result.picture, undefined);
});
