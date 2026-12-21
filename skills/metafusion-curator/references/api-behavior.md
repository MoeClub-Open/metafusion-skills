# API 行为

实例响应与文档冲突时先核当前 OpenAPI 和实际能力；不要通过旧端点或近似字段补偿写入。

## 读取与模型

- 元数据 API 统一 `/api`。字段、词表、关系、模板和 locator 以当前 `definitions.document` 为准，不把种子快照当作实例能力。
- `404` 表示不存在或对当前用户不可见；401/403、限流、网络与解析失败不能当成零结果。分页完整性仅覆盖成功遍历的可见范围。
- 正常实体列表排除 deleted/merged；历史 ID 用 resolve/identity 解析。当前修订以 `revision.version == entity.version` 确定，不默认第一行最新。
- 总量和封面/标签覆盖用公开 `GET /api/catalog/stats`（本地 `mf-platform` 的 `{"action":"entity.stats"}`）；按标签频次读 `/tags`。`entity.list` 会遍历全部匹配结果，limit 仅是每页数量；只为计数不要扫全库。管理端 `/entities/stats` 包含墓碑和 PR 统计，仍需生命周期权限。新接口是否已部署先看目标实例契约，404 不回退成全库扫描。
- 检索顶层条目时建议传 `kinds=work,release,agent,collection,event`，避免单轨 `track`、分集 `content_unit` 或 `expression` 占满首屏。已知多条实体 UUID 时，优先用 `POST /api/catalog/entities/batch`（1–100 个 ID，单次 repeatable-read 快照返回完整结构字段、可见 `contents`、`covers` 与 `missing`；对应本地 `entity.batch` 或 MCP `metafusion_entities_batch`）或 `GET /api/catalog/entities?ids=...`（未指定 `sort` 时保持传入顺序），不要逐个串行 `GET /entities/:id`。
- `GET /api/catalog/entities` 属性筛选除 `field` + `value` 外，还支持 `field` + `values`（同字段多值 OR，与 `value` 互斥）及 `exclude_field` + `exclude_values`（成对排除命中指定值的条目，未填该属性的条目保留；如浏览 `work` 时传 `exclude_field=creation_form&exclude_values=song` 排除单曲曲目）。`kind=release` 读取响应附带只读 `medium_formats` 聚合活动子载体格式频次。
- 读取 `/entities/:id/links` 或 `POST /relationships/query` 时，按任务传入 `classes`（`ownership` / `placement` / `inclusion` / `semantic` / `reference`）、`direction`、`rule_codes`、`peer_kinds`、`active_only`（排除已结束语义边）与 `as_of`（`YYYY` / `YYYY-MM` / `YYYY-MM-DD` 时点切片）；服务端会直接裁剪无关的 SQL 分支（如只读语义关系和属性引用时传 `classes=semantic,reference` 可跳过全部结构表扫描）。
- 身份候选（`POST /api/catalog/entities/candidates` 与 `POST /api/catalog/entities/candidates/batch`）默认索引精确归一题名/别名及 `core_title` 核心题名（折叠全角 ASCII，剥离 `株式会社`/`Co., Ltd.` 等法人词缀、`(TVアニメ)`/`[CD]` 等末尾媒介括号及中点/标点，命中记 `title_core`），传 `include_approximate: true` 额外召回子串与 `pg_trgm`（`word_similarity >= 0.6`）近似题名候选（记 `title_similar`，默认建议 `review`）。可选 `context: {creator, performer, label, catalog_number}` 生成参考评估 `assessment`（`matched_fields`、`conflicts`、`context_summary`、`confidence`、`recommended_action: reuse|review|distinct`）：`nonofficial` 译名与 `nonofficial_aliases` 仅计 `alias`；主分类双端非空且不同会标记 `agent_type_mismatch` / `creation_form_mismatch` / `collection_type_mismatch` 并建议 `distinct`。`context` 仅调整排序与置信度，从不过滤同名异作者候选，服务端从不自动合并。
- 协议层候选接口只读且不阻塞 `stage`；但 Agent 在新建任何实体前必须启用近似查重（本地 `mf-find-identity.ts --approximate`，MCP `catalog_identity_check` / `metafusion_candidates` 传 `include_approximate: true`，站内助手 `catalog_candidates` 传 `titles` 时默认开启），核查 `assessment` 并回读候选详情后再决定复用或新建。本地 `mf-find-identity.ts --variants` 另可在 `title_discovery` 单列首个搜索页的括号变体线索。
- 修订的 snapshot 是写后快照；Track 历史投影可能按可见性裁剪，不能当作完整备份。已有来源只说明其实际支持范围，不自动为最新快照的所有字段背书。
- Release.subjects 和 Track.contents 是结构事实，不是关系边；可在同一副本暂存后原子合入。

## 协作边界

- 正式目录只由工作副本 push 或 PR merge 的同一合并器更新。stage 与 commit 仅改变副本，不能把新 ID 或私有内容显示成已生效事实。
- 一个副本支持多次暂存、多次不可变 commit、多个成员。每次改变用 expected_version，push/rebase 还固定 expected_head；PR merge 固定 PR version 与 source head。
- 合并比较基线、正式目录与副本 tip 的净变更，不相交字段自动合并，重叠不同值整批冲突。对象按键、数组原子；kind 与固定归属不可随普通编辑改变。
- 免审用户 push 直接应用，普通用户 push 创建或更新 PR；PR merge 需要 `catalog.review.manage`。两种路径都保留原作者，合并者单列，实际合入后才计公开贡献。
- 来源、查证记录和质量诊断不是提交条件。身份候选查询可辅助去重，不要求候选确认数组。
- 工作副本成员权限不等于正式目录写权限；私有副本、未合入提交和 PR 不向无权用户公开。
- commit 与 rebase 使用调用方 UUID 确认请求身份；未知结果先查询，不盲目改 ID 重建。创建副本可提供固定 id，fork 必须提供固定 id；响应丢失后按原 ID 回读，不能换 ID 重复创建。

实体退役、合并、恢复与删除关系分别鉴权，均经工作副本提交。定义与文件管理各自独立，目录合入不跨服务。具体流程见[工作副本](workflow.md)，鉴权见[接口范围](endpoint-scope.md)。
