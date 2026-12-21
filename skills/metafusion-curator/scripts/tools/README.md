# 编目工具

在本目录运行。参数以工具 help/schema 为准；[凭据](../README.md)，[服务端载荷](../../references/api-templates.md)。

| 任务 | 工具 |
| --- | --- |
| 外部资料与官方商品页 | `mf-source`；[支持范围](README-providers.md) |
| 只读目录和当前修订 | `mf-platform` |
| 副本派生、暂存/提交、合并/变基、撤销/恢复、标签/stash、PR 与历史 | `mf-workspace` |
| 在副本中暂存单条 Track 收录 | `mf-track-content`，执行仅 stage，随后仍需 commit/push |
| 读取公开字段、词表，管理词项与受控字段 | `mf-definitions`，日常查询用 `read` 或 `list --vocabulary CODE`，管理配置读取加 `--admin` |
| 实体退役、恢复与合并 | [mf-workspace lifecycle](../../references/workflow.md#退役恢复与合并)，预览后加 `--stage` 暂存 |
| 封面上传与完成校验 | [mf-cover](../../references/file-upload.md)，`--file IMAGE` 本地检查，`--apply` 上传 |
| 查重候选与目录快照 | `mf-find-identity`、`mf-catalog-snapshot` |
| 按需诊断 | `mf-audit`、`mf-check-structure`、`mf-audit-external-links`、`mf-audit-provenance`；不阻止编辑 |
| 已确认重复的身份合并 | `mf-merge`，默认只读预览，`--apply` 每对实体提交到一个副本 |

```sh
node mf-source.ts list
node mf-platform.ts list
node mf-workspace.ts help
node mf-find-identity.ts --kind work --title "原题名" --approximate
node mf-catalog-snapshot.ts --publisher AGENT_UUID --catalog-prefix ABC-
node mf-workspace.ts init --dir TASK_DIR --name "修订资料"
node mf-workspace.ts checkout --dir TASK_DIR --entity ENTITY_UUID
node mf-workspace.ts stage --dir TASK_DIR --file operations.json
node mf-workspace.ts commit --dir TASK_DIR --message "修订题名与收录"
node mf-workspace.ts push --dir TASK_DIR --clean
node mf-workspace.ts clean --dir TASK_DIR
node mf-workspace.ts pr-list
node mf-workspace.ts pr-get --pr PR_UUID
node mf-workspace.ts pr-diff --pr PR_UUID --target entity
node mf-workspace.ts history --record ENTITY_UUID --limit 20
node mf-workspace.ts revisions --record ENTITY_UUID --version 1
```

`mf-catalog-snapshot.ts --publisher` 分页读取该 Agent 的 `published_by` 入边，包含联合发行和历史发行。每个 Release 只审计一次，`selection_reasons` 保留匹配的关系 ID。`--catalog-prefix` 与发行商条件同时生效，`--include-release` 可单独补入指定发行。主体错误或关系读取失败时，快照标记为不完整并返回退出码 1。

init 创建服务器副本，也可通过 `--workspace UUID` 连接已有副本。`TASK_DIR` 应建于系统临时目录（`$TMPDIR/mf-<task>`），`.mf-workspace.json` 仅保存精简的副本元信息（不含 `objects` 实体快照），所有工作内容和提交都存服务器。副本可多次 stage、commit，并通过 members 共同编辑；普通用户 push 发 PR，免审用户直接合入。`push --clean` 在直接合入（`applied=true`）后自动清理本地状态与空目录；普通 PR 或人工收尾在合入/关闭后执行 `clean --dir TASK_DIR` 并删除已下载图片和中间 JSON，避免磁盘膨胀。未知结果保留状态并读取副本、commit 与 PR；详见[协作流程](../../references/workflow.md)。

正文和图片都使用普通 stage patch，没有单独的文章写通道。source_refs、候选查证数组和来源池不是 stage/commit 参数。

计数或看图片/标签覆盖用 `mf-platform` 计划 `{"action":"entity.stats"}`；`entity.list` 会遍历全部匹配结果，limit 只是页大小。stage 文件接受操作数组或 `{operations:[…]}`；缺失 create ref 自动补名，成功结果在 `result.refs` 返回 UUID、`workspace.version` 返回新版本。创建/checkout 每次最多 100 个实体与关系，stage 每次最多 100 个操作，可分次保存后统一 commit。多行提交说明用 `commit --message-file message.txt`，或 `--message-file -` 从标准输入读取。

批量读取与定向查询：已知 1–100 个实体 UUID 时用 `{"action":"entity.batch","ids":[...]}` 一次取回完整实体、`covers` 与 `missing`；关键词检索顶层对象时在 `entity.list` 的 `params` 中传 `kinds:"work,release,agent,collection"`（属性多值过滤与排除可用 `field` + `values`、`exclude_field` + `exclude_values`）；只看某类关联时在 `entity.links` 传 `params:{classes:["semantic","reference"]}` 跳过无关结构表扫描。

`mf-track-content` 计划是 `{workspace_id,expected_version,track_id,inclusion}`，expected_version 是副本版本；默认预览不写，`--apply` 仅暂存收录，不自动提交或合入。

`mf-platform` 的 `entity.lifecycle-impact` 自动翻页核对影响指纹。`mf-merge` 在同一个提交中补全保留实体、删除冗余关系并执行身份合并，`--sources` 提供可选合并来源。每对候选独立提交，跨候选不保证原子性。待审 PR 或未知结果停止后续批次，已应用但回读失败时检查原提交和旧 ID 的 `/resolve`，不重放。

`mf-definitions` 支持词项 upsert 和 `action:"field.create"` 新增字段，不替换已有同码字段；list 字段必须有 items。定价示例见[list-price-field.json](templates/list-price-field.json)。定义默认预览，`--apply` 执行；开关不替代用户授权。

`mf-definitions read --field creation_form` 只输出指定字段的定义。`read` 保留完整已发布文档，词项位于 `definitions.document.vocabularies.<code>.terms`，是按 code 索引的对象。`list --vocabulary picture_role` 输出指定词表摘要，`items[].terms` 是带 code 的数组。

`mf-audit-external-links` 按当前外链类型选择 Bangumi 条目、人物、角色或单集接口，并检查 MusicBrainz 普通、发行、录音外链；同一实体的每条匹配外链分别核对。ID 从必填 URL 解析，提供了 external_id 时还须与 URL 一致。`checked` 计外链数，`ok` 仅表示类型和题名线索相符，`identity_verified` 仍为 false；来源不可用列入 unknown，审计不自动修改目录。

来源 help/list 不联网，读取用 `run <operation> <arg>`；若需落盘运行输出只放系统临时目录并在任务结束一并删除，不放进技能安装目录或主仓 `docs-local/`，也不保存大体积原始响应或全库分页快照。所有来源与诊断工具都是可选辅助，不构成提交门槛。

AniList 搜索默认动画；漫画和轻小说用 `node mf-source.ts run anilist.search "检索词" --type MANGA`。详情裸 ID 也可用 `--type MANGA`，URL 中的 `/anime/`、`/manga/` 按原链接决定类型。

AniList 的详情和检索候选都返回来源原始 `genres`，不由程序猜测或自动写入目录。保存候选时保留完整对象：`url` 是本次实际读取地址，`human_page` 是资料页面链接，后者不表示已额外读取；iTunes 候选的页面地址另在 `data.raw.hits[].url`。缺 URL 时省略引用行，不能把 `null` 或 `undefined` 拼进提交说明，来源仍为可选。

**新建前近似查重（Agent 硬规）**：暂存任何 `action:"create"` 前，必须先运行 `node mf-find-identity.ts --kind <kind> --title "<title>" --approximate`（向服务端传 `include_approximate: true`；已知主分类时一并传 `--attribute agent_type=...` / `creation_form=...` / `collection_type=...` 以标记 `*_mismatch` 冲突）。服务端默认索引 `core_title`（去法人词缀、末尾媒介括号与中点标点，记 `title_core`），`--approximate` 额外召回子串与 `pg_trgm`（`word_similarity >= 0.6`）近似候选（记 `title_similar`，默认建议 `review`）。凡返回 `reuse` 或 `review` 候选，Agent 必须检查 `assessment`（`reuse|review|distinct`、`conflicts`、`context_summary`）并用 `entity.batch` / `entity.links` 读取候选详情与关系后再决定复用已有 UUID 还是新建独立实体。另可用 `--variants` 在 `title_discovery.items` 补充搜索首个结果页的带括号变体（失败记入 `title_discovery.failures`，不混入原生候选）。
