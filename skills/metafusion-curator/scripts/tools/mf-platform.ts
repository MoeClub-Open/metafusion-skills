#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CatalogEntity, RequestOptions } from "../metafusion-api.ts";
import { readEntityLinks, validateLinkParams } from "./mf-links.ts";
import {
  request as apiRequest,
  collectPages,
  publicFailure,
} from "../metafusion-api.ts";

const ACTIONS = [
  "entity.get",
  "entity.batch",
  "entity.list",
  "entity.stats",
  "entity.resolve",
  "entity.lifecycle-impact",
  "entity.current-revision",
  "entity.links",
  "entity.occurrences",
  "release.toc",
  "definitions",
  "contract",
];
const FILTERS = new Set(
  "id ids kind kinds q state work_id content_unit_id release_id medium_id parent_id field value values exclude_field exclude_values tags tags_mode original_language has_pictures sort order locale".split(
    " ",
  ),
);
const record = (x: unknown): x is Record<string, any> => x !== null && typeof x === "object" && !Array.isArray(x);
const entity = (x: unknown, id?: string): x is CatalogEntity =>
  record(x) &&
  typeof x.id === "string" &&
  (!id || x.id === id) &&
  ["agent", "collection", "work", "content_unit", "expression", "release", "medium", "track", "event"].includes(x.kind) &&
  Number.isSafeInteger(x.version) &&
  x.version > 0 &&
  typeof x.title === "string" &&
  ["active", "deleted", "merged"].includes(x.state) &&
  x.review_status === "reviewed";
export function listOperations() {
  return ACTIONS.map((action) => ({
    action,
    mode: "read",
    paginated: ["entity.list", "entity.links", "entity.lifecycle-impact"].includes(action),
  }));
}
export function schemaFor(action?: string) {
  if (action !== undefined && !ACTIONS.includes(action))
    throw new Error("unsupported_action");
  const one = (a) => ({
    type: "object",
    additionalProperties: false,
    required: [
      "action",
      ...(["definitions", "contract", "entity.list", "entity.stats"].includes(a)
        ? []
        : a === "entity.batch"
          ? ["ids"]
          : a === "entity.lifecycle-impact" ? ["id", "params"] : ["id"]),
    ],
    properties: {
      action: { const: a },
      ...(["definitions", "contract", "entity.stats"].includes(a)
        ? {}
        : a === "entity.list"
          ? {
              params: {
                type: "object",
                properties: Object.fromEntries(
                  [...FILTERS].map((k) => [k, {}]),
                ),
                additionalProperties: false,
              },
              limit: { type: "integer", minimum: 1, maximum: 100 },
            }
          : a === "entity.batch"
            ? {
                ids: {
                  type: "array",
                  minItems: 1,
                  maxItems: 100,
                  items: { type: "string", minLength: 1 },
                },
              }
            : a === "entity.lifecycle-impact"
              ? {
                  id: { type: "string", minLength: 1 },
                  params: {
                    type: "object", additionalProperties: false, required: ["action"],
                    properties: {
                      action: { enum: ["delete", "restore", "merge"] },
                      target_id: { type: "string", minLength: 1 },
                    },
                    if: { properties: { action: { const: "merge" } } },
                    then: { required: ["target_id"] },
                    else: { not: { required: ["target_id"] } },
                  },
                }
            : a === "entity.links"
              ? {
                  id: { type: "string", minLength: 1 },
                  params: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      direction: { enum: ["both", "outgoing", "incoming"] },
                      classes: {},
                      rule_codes: {},
                      peer_kinds: {},
                      active_only: { type: "boolean" },
                      as_of: { type: "string" },
                    },
                  },
                }
          : { id: { type: "string", minLength: 1 } }),
    },
  });
  return action === undefined ? { oneOf: ACTIONS.map(one) } : one(action);
}
export const PLAN_SCHEMA = Object.freeze(schemaFor());
export function validatePlan(plan) {
  if (!record(plan) || !ACTIONS.includes(plan.action))
    return "unsupported_action_use_mf_workspace_for_edits";
  const allowed =
    plan.action === "entity.list"
      ? ["action", "params", "limit"]
      : plan.action === "entity.batch"
        ? ["action", "ids"]
        : ["entity.links", "entity.lifecycle-impact"].includes(plan.action)
          ? ["action", "id", "params"]
      : ["definitions", "contract", "entity.stats"].includes(plan.action)
        ? ["action"]
        : ["action", "id"];
  if (Object.keys(plan).some((k) => !allowed.includes(k)))
    return "invalid_plan";
  if (
    allowed.includes("id") &&
    !(typeof plan.id === "string" && plan.id.trim())
  )
    return "invalid_plan";
  if (plan.action === "entity.batch") {
    if (
      !Array.isArray(plan.ids) ||
      plan.ids.length < 1 ||
      plan.ids.length > 100 ||
      plan.ids.some((id) => typeof id !== "string" || !id.trim())
    )
      return "invalid_batch_ids";
  }
  if (plan.action === "entity.lifecycle-impact") {
    const p = plan.params;
    if (!record(p) || Object.keys(p).some((k) => !["action", "target_id"].includes(k)) ||
        !["delete", "restore", "merge"].includes(p.action) ||
        (p.action === "merge"
          ? typeof p.target_id !== "string" || !p.target_id.trim() || p.target_id === plan.id
          : p.target_id !== undefined))
      return "invalid_lifecycle_params";
  }
  if (plan.action === "entity.links") {
    const bad = validateLinkParams(plan.params);
    if (bad) return bad;
  }
  if (plan.action === "entity.list") {
    if (
      plan.params !== undefined &&
      (!record(plan.params) ||
        Object.keys(plan.params).some((k) => !FILTERS.has(k)))
    )
      return "invalid_list_params";
    if (
      plan.limit !== undefined &&
      (!Number.isSafeInteger(plan.limit) || plan.limit < 1 || plan.limit > 100)
    )
      return "invalid_limit";
  }
  return null;
}
const entityPath = (id, suffix = "") =>
  `/api/catalog/entities/${encodeURIComponent(id)}${suffix}`;
async function read(requestFn, p, options: RequestOptions = { tries: 4 }) {
  try {
    return await requestFn(p, options);
  } catch {
    return { status: 0, body: { error: "network" } };
  }
}
function failure(r) {
  return {
    ok: false,
    outcome:
      r.status === 0 || r.status >= 500
        ? "unknown"
        : r.status === 429
          ? "rate_limited"
          : "rejected",
    reason: publicFailure(r).error,
    httpStatus: r.status,
  };
}
// 不能把来自不同目录版本的分页结果拼成一次已核对的预览。
async function lifecycleImpact(plan, requestFn) {
  const items = [];
  let first;
  do {
    const query = new URLSearchParams({ ...plan.params, limit: "50", offset: String(items.length) });
    const r = await read(requestFn, entityPath(plan.id, `/lifecycle-impact?${query}`));
    if (r.status !== 200) return failure(r);
    const page = r.body;
    if (!record(page) || page.entity_id !== plan.id || page.action !== plan.params.action ||
        (page.target_id || undefined) !== plan.params.target_id ||
        !Number.isSafeInteger(page.version) || page.version < 1 ||
        typeof page.fingerprint !== "string" || !page.fingerprint || typeof page.blocked !== "boolean" ||
        !Number.isSafeInteger(page.total) || page.total < 0 || page.offset !== items.length ||
        !Number.isSafeInteger(page.limit) || page.limit < 1 || page.limit > 50 ||
        !Array.isArray(page.items) || page.items.length !== Math.min(page.limit, page.total - page.offset) ||
        !page.items.every((item) => record(item) && ["entity", "relation"].includes(item.target) &&
          typeof item.id === "string" && item.id && typeof item.action === "string" && item.action))
      return { ok: false, outcome: "partial", reason: "lifecycle_impact_invalid" };
    first ??= page;
    if (["version", "fingerprint", "total", "blocked"].some((key) => page[key] !== first[key]))
      return { ok: false, outcome: "partial", reason: "lifecycle_impact_changed" };
    items.push(...page.items);
  } while (items.length < first.total);
  return { ok: true, outcome: "complete", data: { ...first, items } };
}
export async function runPlan(plan, { requestFn = apiRequest }: Record<string, any> = {}) {
  const invalid = validatePlan(plan);
  if (invalid)
    return { ok: false, outcome: "rejected", applied: false, reason: invalid };
  if (plan.action === "entity.lifecycle-impact") return lifecycleImpact(plan, requestFn);
  if (plan.action === "entity.list") {
    const result = await collectPages("/api/catalog/entities", {
      params: plan.params ?? {},
      limit: plan.limit ?? 100,
      requestFn,
    });
    return {
      ok: result.coverage.complete,
      outcome: result.coverage.complete ? "complete" : "partial",
      ...result,
    };
  }
  if (plan.action === "entity.links") {
    try {
      return { ok: true, outcome: "complete", data: await readEntityLinks(plan.id, { params: plan.params, requestFn }) };
    } catch (error) {
      return { ok: false, outcome: "partial", reason: String(error) };
    }
  }
  if (plan.action === "entity.batch") {
    const ids = [...new Set(plan.ids.map((id: string) => id.trim()))];
    const r = await read(requestFn, "/api/catalog/entities/batch", { method: "POST", body: { ids } });
    if (r.status !== 200) return failure(r);
    const valid =
      record(r.body?.items) &&
      Array.isArray(r.body?.missing) &&
      Object.entries(r.body.items).every(([k, v]) => entity(v, k));
    return valid
      ? {
          ok: true,
          outcome: "complete",
          data: r.body,
          visibilityScope: "current caller-visible response",
        }
      : { ok: false, outcome: "partial", reason: "response_shape_invalid" };
  }
  const paths = {
    "entity.stats": "/api/catalog/stats",
    "entity.get": entityPath(plan.id),
    "entity.resolve": entityPath(plan.id, "/resolve"),
    "entity.occurrences": entityPath(plan.id, "/occurrences"),
    "release.toc": `/api/catalog/releases/${encodeURIComponent(plan.id)}/toc`,
    definitions: "/api/catalog/definitions",
    contract: "/api/openapi.json",
  };
  if (plan.action === "entity.current-revision") {
    const current = await read(requestFn, entityPath(plan.id));
    if (current.status !== 200) return failure(current);
    if (!entity(current.body, plan.id))
      return { ok: false, outcome: "partial", reason: "entity_shape_invalid" };
    const history = await read(requestFn, entityPath(plan.id, `/revisions?version=${current.body.version}&limit=1`));
    if (history.status !== 200) return failure(history);
    const candidates = history.body?.items?.filter(
      (x) => x.version === current.body.version,
    );
    if (
      !Array.isArray(candidates) ||
      candidates.length !== 1 ||
      !entity(candidates[0].snapshot, plan.id) ||
      candidates[0].snapshot.version !== current.body.version
    )
      return {
        ok: false,
        outcome: "partial",
        reason: "current_revision_shape_invalid",
      };
    return {
      ok: true,
      outcome: "complete",
      entity: current.body,
      revision: candidates[0],
      selectedBy: "revision.version === entity.version",
    };
  }
  const r = await read(requestFn, paths[plan.action]);
  if (r.status !== 200) return failure(r);
  const valid =
    plan.action === "entity.get"
      ? entity(r.body, plan.id)
      : plan.action === "entity.resolve"
        ? entity(r.body) && r.body.state !== "merged" && !r.body.redirect_id
        : plan.action === "definitions"
          ? record(r.body?.document) && typeof r.body.etag === "string"
          : plan.action === "entity.stats"
            ? record(r.body?.kinds) && ["total", "with_pictures", "with_tags"].every((key) => Number.isSafeInteger(r.body[key]) && r.body[key] >= 0)
            : plan.action === "contract"
              ? record(r.body?.paths) && typeof r.body.openapi === "string"
              : plan.action === "entity.occurrences"
                ? Array.isArray(r.body?.items)
                : record(r.body);
  return valid
    ? {
        ok: true,
        outcome: "complete",
        data: r.body,
        visibilityScope: "current caller-visible response",
      }
    : { ok: false, outcome: "partial", reason: "response_shape_invalid" };
}
export function helpText() {
  return "mf-platform list | schema [action] | --plan plan.json [--out result.json]\n只读目录查询；总量与封面/标签覆盖用 entity.stats，已知 1–100 个 ID 批量水合用 entity.batch，关联读取可用 entity.links 的 params.classes 裁剪分支。entity.list 会遍历全部匹配结果，limit 是每页数量。entity.lifecycle-impact 自动翻页预览影响，params.action 指定 delete、restore 或 merge，合并需带 params.target_id。编辑使用 mf-workspace init/checkout/stage/commit/push。";
}
export async function runCli(
  argv = process.argv.slice(2),
  { requestFn = apiRequest, stdout = process.stdout }: Record<string, any> = {},
) {
  const print = (x) =>
    stdout.write(
      typeof x === "string" ? x + "\n" : JSON.stringify(x, null, 2) + "\n",
    );
  if (!argv.length || ["help", "--help"].includes(argv[0])) {
    print(helpText());
    return 0;
  }
  if (argv[0] === "list") {
    print(listOperations());
    return 0;
  }
  if (argv[0] === "schema") {
    print(schemaFor(argv[1]));
    return 0;
  }
  let planFile, out;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--plan") planFile = argv[++i];
    else if (argv[i] === "--out") out = argv[++i];
    else throw new Error(`unknown_argument:${argv[i]}`);
  }
  if (!planFile) throw new Error("plan_required");
  let fd;
  if (out) fd = fs.openSync(path.resolve(out), "wx", 0o600);
  try {
    const result = await runPlan(
      JSON.parse(fs.readFileSync(planFile, "utf8")),
      { requestFn },
    );
    if (fd !== undefined)
      fs.writeFileSync(fd, JSON.stringify(result, null, 2) + "\n");
    else print(result);
    return result.ok ? 0 : 1;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)
  runCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(JSON.stringify({ ok: false, error: String(error) }));
      process.exitCode = 1;
    });
