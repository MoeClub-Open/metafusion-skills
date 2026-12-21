# 服务器副本、提交与合并

服务器工作副本保存正式目录的基线、已提交内容和未提交改动。可以跨页面、跨会话编辑，多次操作合成一次 commit，也可以连续 commit 后一次 push。实时副本只对所有者和成员可见；审核人读取冻结 PR 和已 push 的提交，不能据审核权限读取实时副本。不能把副本中的新 ID 当作正式目录已存在的对象。

云端工具见[云端操作](cloud.md)，请求形状见[载荷](api-templates.md)。本地 `mf-workspace.ts` 保存实例与 workspace_id 等连接状态，不保存令牌；凭据见[本地运行时](../scripts/README.md)。

## 编辑与提交

暂存前必须逐条读过要写的内容：抓取结果、模型生成或从他人清单转抄的字段，未经阅读核对不得成批 stage。条数多不是问题，没人读过才是问题（见 [SKILL.md](../SKILL.md) 的硬规）。译名、职衔署名、关系端点与季归属四类要对着原文逐行确认；读不到依据就留空，并在提交说明里写明缺什么依据。

**新建前近似查重（Agent 硬规）**：HTTP 与副本协议层将 `/api/catalog/entities/candidates` 及 `/candidates/batch` 作为只读辅助接口，不阻断 `stage`，也不要求提交 `reviewed_candidate_ids`；但对于 AI Agent（技能、MCP、站内助手、Planner/Worker），在暂存任何 `action: "create"` 前**必须**先执行带近似匹配的身份候选查询。候选接口默认索引 `core_title`（折叠全角 ASCII，剥离 `株式会社`/`Co., Ltd.` 等法人词缀、`(TVアニメ)`/`[CD]` 等末尾媒介限定括号及中点/标点，命中记 `title_core`），传 `include_approximate: true`（本地 `--approximate`）额外召回子串与 `pg_trgm`（`word_similarity >= 0.6`）近似题名候选（记 `title_similar`，默认建议 `review`）；主分类不一致（`agent_type_mismatch` / `creation_form_mismatch` / `collection_type_mismatch`）在 `assessment.conflicts` 报告并建议 `distinct`。凡返回 `reuse` 或 `review` 候选，Agent 必须检查 `assessment` 并回读候选实体详情与关联边，确认复用已有 UUID 还是新建独立实体（如同名 `song` Work 与 `single`/`original_album` Work、第 1 季与第 2 季）。

在技能的 `scripts/tools/` 目录运行，`TASK_DIR` 必须设在系统临时目录（如 `$TMPDIR/mf-<task>` 或 `$env:TEMP\mf-<task>`），不得设在 `metafusion-skills/` 或 `MetaFusion/docs-local/` 内：

```sh
node mf-find-identity.ts --kind work --title "待建题名" --attribute creation_form=tv_anime --approximate
node mf-workspace.ts init --dir TASK_DIR --name "修订发行资料"
node mf-workspace.ts checkout --dir TASK_DIR --entity ENTITY_UUID
node mf-workspace.ts stage --dir TASK_DIR --file operations.json
node mf-workspace.ts commit --dir TASK_DIR --message "修订发行题名与收录"
node mf-workspace.ts status --dir TASK_DIR
node mf-workspace.ts push --dir TASK_DIR --clean
```

`operations.json` 是 stage 的操作数组，示例见[协作载荷](api-templates.md#协作载荷)。已有副本可用 `init --dir TASK_DIR --workspace WORKSPACE_UUID` 连接。stage 可重复执行；读取返回的 refs，用稳定 UUID 在后续操作或提交中引用新对象。`commit` 固定当前未提交改动，生成不可变提交并记录实际操作者；提交后仍可继续编辑。`push` 合并副本基线到已提交 head 的净变更；存在未提交改动时，先完成 commit 再 push。

需要共同编辑时，由副本拥有者通过 `members --file userids.json` 管理成员；成员编辑同一副本时也使用返回的最新 version。多人各自创建副本则在合入时处理差异。来源和查证清单不替代身份判断，但它们均不是协议必填项。

## 推送与 PR

- 具有 `catalog.review.bypass` 的用户可直接 push 合入正式目录。
- 其他用户 push 创建或更新同一副本的 PR；返回 `applied=false` 和 `pull_request`，正式目录保持不变。PR 创建成功不表示没有合并冲突；合并时仍会重新检查。可以继续提交并再次 push 更新 PR。
- `pr-list`、`pr-get --pr UUID` 查看 PR，`pr-edit --pr UUID --file patch.json` 更新标题或状态，有审核权限的用户用 `pr-merge --pr UUID` 合并。作者与合并者分开记录，关闭 PR 不改变正式目录。
- `applied=true` 才表示正式目录已更新。合入后回读相关实体、关系与收录；个人主页只把实际合入的提交计作公开目录贡献。

## 退役、恢复与合并

核对[操作权限](endpoint-scope.md)和用户指定范围。在已初始化的副本中，退役实体可以省去单独 checkout。先查看影响，核对后再暂存。

```sh
node mf-workspace.ts lifecycle --dir TASK_DIR --entity ENTITY_UUID --action delete
# 核对受影响的实体与关系，确认 blocked=false 后再执行下一条
node mf-workspace.ts lifecycle --dir TASK_DIR --entity ENTITY_UUID --action delete --stage
node mf-workspace.ts diff --dir TASK_DIR
```

恢复时两条命令均改用 `--action restore`。合并时用 `--entity LOSE_UUID --action merge --target-id KEEP_UUID`。每个本地副本只保存最近一次成功预览的必要参数，工具自动分页并携带当时的版本和指纹。操作、目标或副本版本改变后须重新预览。出现 409 时先检查副本状态和差异。暂存不会提交、推送或改变正式目录，接着按上方流程 commit 和 push，合入后生效。

仅查询影响、不关联副本时可用 `node mf-platform.ts --plan plan.json`。示例计划如下，合并时 `id` 是重复项，`target_id` 是保留项。

```json
{"action":"entity.lifecycle-impact","id":"<duplicate_uuid>","params":{"action":"merge","target_id":"<keep_uuid>"}}
```

退役与恢复分别传 `params.action=delete` 或 `restore`，省略 `target_id`。退役会移除以该实体为端点的关系。恢复需要当前退役版本的合入前快照，仅同时恢复当时由该实体退役移除的关系。确认 `blocked=false`、身份方向、影响范围与版本后，按[载荷](api-templates.md#协作载荷)暂存并提交。若预览不可用或已过期，核对实例契约，重新读取。删除关系使用关系 ID，移除单条 Track 收录用 `content_change.action=delete`，两者不能互换。

`mf-merge.ts --merge KEEP_UUID,LOSE_UUID` 默认只读，核对方向与字段冲突后才用 `--apply`。同一对的字段补全、冗余关系删除和实体合并共用一次提交。遇到 PR 先等待处理，未知结果按原副本和提交回读，勿重复 push。合入后核对旧 ID 的 `/resolve` 结果。定义管理和文件操作独立于目录副本。

## 并发、冲突与恢复

每次改变副本带 `expected_version`，push/rebase 另带 `expected_head`；PR merge 带 PR 的 version 与 head。工具保存并提交读取时的版本，CAS 冲突后先重新读取，不用新版本号盲目重放旧编辑。

合并比较共同基线、当前正式目录和副本已提交内容。不同字段的修改可自动合并；不相交的正文行也自动合并；重叠修改返回冲突，数组按完整值处理。撤销回基线的内容不会再次覆盖正式目录。

`workspace_conflict` 的每项包含 target、id、pointer、base、current、proposed 和 current_version。核对双方意图后，用 `rebase --file rebase.json` 传原生请求对象（含 resolutions）；每项传明确值或 remove，commit_id 原样取冲突的 source_commit_id，后一步冲突时保留先前解决项；同时固定 expected_version/head，生成新提交，旧提交保留。若正式目录再次变化，重新获取冲突，不沿用过时的 current_version。resolution 形状见[载荷](api-templates.md#冲突解决)。

网络失败不能证明操作未执行。保留本地状态、workspace_id、commit ID 与 PR ID，通过 status、`receipt --commit UUID` 和 pr-get 确定实际结果；不把未知结果当作需要新建提交。遵守 `Retry-After`，不自动增加并发绕过限流。结果明确且无恢复需要后（如 `push` `applied=true` 或 PR 已合入/关闭），立即使用 `node mf-workspace.ts clean --dir TASK_DIR`（或 `push --clean`）清除 `.mf-workspace.json` 及空目录，并删除 `TASK_DIR` 内的临时脚本、操作 JSON、响应转储与已上传图片；禁止把 `stage`/`push` 全量输出或全库列表长期留存磁盘。

## 分支与历史

`fork --dir NEW_DIR --commit UUID` 从冻结提交派生；正式目录检查点用 `--entity/--relation` 选择记录。`version --file action.json` 转发原生 operation：merge、cherry_pick、revert、restore、amend、squash、reset、discard。`rebase --onto UUID --file rebase.json` 逐个重放待合入编辑；对象中的 order 可重排、筛选，[] 丢弃全部。所有改写保留原提交、原作者及替代关系，仍需 push 才生效。

`tag/stash --file action.json` 管理标签、搁置；events/tags/stashes/commits 读取分页历史。head/history、revisions --record UUID、commit-diff/snapshot/compare/blame --commit UUID、pr-diff/pr-commits --pr UUID 可直接读取，无需 --dir；compare 另带 --base BASE。diff --dir DIR 比较工作内容与最近提交，--basis base 比较 checkout 基线。历史可按 --record/--target、--author、--since/--until 筛选，commits 另有 --state active|pending|integrated|replaced|all；revisions 可带 --version N。原生载荷与 scope 的含义以 [API 文档](https://github.com/MoeclubM/metafusion-docs/blob/main/docs/api-commits.md) 为准，单页不能视为完整历史。请求 ID、version/head 由本地状态固定，未知结果先读 receipt/status，不换 ID 重交。
