# 实体与层级

创作与发行分开；字段/关系以实例当前 definitions 为准。命名见 [LRM 规范](../../lrm-catalog-standards/SKILL.md)，请求见 [API 载荷](api-templates.md)。

## 九种实体

```text
Agent：个人 / 团体 / 机构 / 虚构角色（attributes.agent_type）
Collection：跨媒体企划 / 作品系列 / 选集 / 展会特辑（attributes.collection_type），经 includes 聚合
Work：创作身份与正式题名（attributes.creation_form 区分 song 与单曲/专辑/动画/游戏等）
├── ContentUnit：同 Work 的章 / 集 / 篇目（attributes.entry_role），parent_id 构成目录树
└── Expression：可复用正文 / 译文 / 录音 / 正片版本（attributes.version_label）
Release：独立地区 / 平台 / 渠道 / 版本发行（edition_type / edition_batch / distribution_channel / release_status），经 subjects 声明 Work
├── published_by → Agent（发行商，可多方）
├── operated_by → Agent（运营商，可多方）
└── Medium：盘 / 卷 / 文件集（attributes.format + role）
    └── Track：容器内位置（attributes.role）
        └── contents[] → Expression（position、locator、sources）
Event：跨实体活动与里程碑（attributes.event_type / target_ids / related_assets），经 recorded_at / released_at / includes / 署名及时间线索引关联
```

- **主分类、发行归属与时态重建边界**：
  - `Work` 与 `Release` 职责分离：`Work` 只放作品身份、研发（`developed_by`）、创作署名及跨市场通用事实；每个具有独立发行身份的地区、平台、渠道或版本建独立 `Release`（填写 `country`、`platform`、`distribution_channel`、`channel`、`edition_date`、`release_status`），发行商与运营商只通过 `Release → Agent` 的 `published_by` / `operated_by` 多值关系记录，范围与有效期 `[valid_from, valid_to)` 写入关系属性，普通版本补丁、活动更新或仅更换图标不拆新 `Release`。
  - 追加式图片与全维度时态事实：`pictures[]` 追加保留全部历史封面、`key_visual`、`logo` 与 `app_icon`（替换时关闭旧项 `valid_to` 并前置新项，不删旧资产）；九类实体共通 `former_names` 与 `attribute_history`（含 `release_status`），配合 `external_links` 与语义关系的 `[valid_from, valid_to)` 左闭右开区间及范围字段，供 `/timeline`、`/as-of`、`/compare`、`/pictures` 重建任意时点状态，未知历史区间保留为空而不倒填现值。
  - `Agent` 通过 `attributes.agent_type`（`person` / `group` / `organization` / `character`）区分主体子类型；改名历史填 `former_names`，分段活动期填 `activity_periods`，机构隶属与继承拆并走 `subsidiary_of` / `succeeded_by`。
  - `Collection` 通过 `attributes.collection_type`（`franchise` 跨媒体企划 / `series` 作品系列 / `anthology` 选集丛书 / `event_catalog` 展会活动特辑）区分集合性质；跨媒体企划（`franchise`）或系列（`series`）通过语义关系 `includes`（`collection|work|event -> work|collection|event`）聚合旗下各季 TV 动画、剧场动画、OVA/ONA、游戏、漫画、小说及企划音乐 `Work`。
  - `Work` 通过 `attributes.creation_form` 表达创作形态：单首乐曲建 `Work` 时填 `song`（仅作为曲目被收录时**绝不填** `original_album` 或 `single`）；有独立创作/企划身份的单曲、EP、原创专辑、同人专辑、原声集、精选集分别建 `Work` 并填 `single` / `ep` / `original_album` / `doujin_album` / `soundtrack` / `compilation_album`，经 `includes` 包含各首 `song` `Work`。同名主打歌 `Work`（`song`）与同名标题单曲/专辑 `Work`（`single` / `original_album`）按各自身份独立存在。
  - **双层事件模型**：多主体/多作品共用的演唱会、巡演、音乐节、展会（如 Comiket）、颁奖礼或跨平台重大节点建顶层 `Event`（`attributes.event_type`、`target_ids`、`related_assets`），巡演与分场次用 `includes`（`event -> event`），现场录音/映像用 `recorded_at`（`work|content_unit|expression -> event`），展会首发/颁布盘用 `released_at`（`release -> event`）；仅属于单个条目的公布、测试、正式发行、版本更新、图标/封面更换、改名、发行/运营更替、停服、恢复运营等节点写内嵌 `attributes.events[]`（需要关联顶层活动时填子字段 `event`）。
- `Release` 读取响应附带只读聚合 `medium_formats`（按活动子 `medium` 汇总 `format` 频次），不落库、不进快照。仅[目录图片](file-upload.md)交由存储服务托管。作品保留外部标识和来源链接，不写入创作题名或目录属性。
- **新建前近似查重（Agent 硬规）**：执行任何 `action: "create"` 前，必须启用近似匹配查询身份候选（本地 `mf-find-identity.ts --approximate`，MCP `catalog_identity_check` / `metafusion_candidates` 传 `include_approximate: true`），核查 `assessment`（`reuse|review|distinct`、`title_core`、`title_similar` 及主分类冲突）并回读候选详情与关联边后再决定复用或新建。

## 归属与收录

- ContentUnit/Expression 必须有 work_id；ContentUnit.parent_id 同 Work。Expression 可有同 Work 的 content_unit_id，**没有 parent_id**。
- Medium.release_id 必填，parent_id 同 Release；Track.medium_id 必填，parent_id 同 Medium。父级不得自环、跨域或成环。
- 普通编辑不改 kind/work_id/release_id/medium_id；换归属须重建。
- Track.contents 是结构性收录，不是 relation；expression_id 指表达，position 是该 Track 内顺序，locator 是实际载体的页码/时间码/路径等。sources 可选保存已有收录资料，空缺不补造。
- contents.position 在该 Track 内唯一；兄弟 Track.position 服务端不保证唯一，曲序需另核。
- Release.subjects 声明全部收录 Expression 所属 Work；遗漏会 `undeclared_release_subject`。role 取当前启用 release_role，(work_id,role) 不重复。
- `track_work` 是 release_role 词项，不是 relation；仅启用时表示发行中作为曲目收录的 Work（可含已证实影音作品）。词项结构 names/enabled，不虚构 description/source/metadata；role 不能替代 Expression 收录。
- 正常收录的曲目不能标成 `supplement` 特典作品；缺准确 role 时按[定义扩展](model-gaps.md)处理，不借近似词项通过校验。
- subjects/medium 可为空而入库，但不等于收录完整。先声明 subjects，再补 Track.contents；同一 commit 原子维护，跨批次失败核已提交部分。
- attributes 受当前 enabled/applicable_kinds 与词表约束，没有实体 types；细节见 [字段](types-and-fields.md)。

## 条目正文

目标实例的 OpenAPI 声明 `Translation.body` 时，`translations.<locale>.summary` 保存简短纯文本简介，`body` 保存可选 Markdown 条目说明（每语种最多 100000 个 Unicode 字符）。正文由目录服务共同维护，沿用实体权限、副本提交与修订；它不等于被编目 Expression 的原文，也不替代日期、署名、收录及关系等结构化事实。社区承载讨论与署名考据。

正文使用副本中的 `/translations/<locale>/body` patch，保留其他语言和字段；来源和查证记录可选。同一正文的并发冲突需要阅读双方内容后合并。

## 表达与版本

| 能力 | 约束 |
| --- | --- |
| `usage=expression_composition`（种子 expression_part） | 同 Work 的有序表达组成；跨同用途码不可重复部分/position，共同无环；parts/wholes 只给直接边，不递归展平或证明等同 |
| `usage=release_group`（种子 edition_of） | Release 显式归 Work/Collection；跨同用途码每个发行最多一组；共同 subjects 不证明版本组 |
| 跨发行收录 | 同一 Expression 可被多个 Track 引用；反查用 `GET /api/catalog/entities/{id}/occurrences` |

新能力须确认已部署；改编、续作、原声带、角色登场用相应语义关系，不改表达创作归属。

Work 唯一不代表 Expression 唯一；录音室、现场、伴奏、混音按实际身份区分，不能只凭标题、Work 或共同发行合并。表达证据不足时只补已确认 subjects，contents 留空。

多作品盒装保留各作品自己的 Expression，用 subjects + Medium/Track 收录。仅汇编有独立创作证据时另建 Work；盒装品番不挂单部 Work，不伪造 work_id 绕过校验。

## 译本归属

先区分题名翻译、内容翻译与独立发行。只翻译了标题或简介时填写已有条目的语言资料，不新建表达或发行。

| 已确认的事实 | 建模方式 |
| --- | --- |
| 出版社或授权方独立发行译本 | 新建或复用该版 Release，`subjects[].work_id` 指向原 Work。另记录译文 Expression，发行日期、书号、发行方留在 Release 层。 |
| 第三方翻译、字幕组译文、社区汉化 | 在原 Work 下新建或复用译文 Expression。仅有翻译文件或语言差异时不建 Release 或 Medium。 |
| 同一版内置多语或追加译文 | 同一 Release 可收录多个 Expression，不按语种复制发行。 |

原文、译文都是 Expression。用 `translation_of` 从译文指向其实际依据的原文表达，译者署名用 `译文 Expression → translated_by → Agent`。多个译者版本分别记录，重印沿用同一份译文时复用表达。章节译文与整本译文要分清层级。原文表达尚未确认时先留空，不能用 Work、Release 或 Medium 代替端点。

Medium 只表示纸质册、光盘或实际数字载体。确认目录后用 `Track.contents[].expression_id` 连接具体译文，不为补齐层级虚构载体或收录位置。

## 跨媒介落点

| 场景 | 编目 |
| --- | --- |
| 跨媒体企划 | 企划本体建 `Collection`（`collection_type="franchise"`），经 `includes` 收录各季 TV 动画、剧场版、游戏、漫画、小说及音乐企划 `Work`；各作之间的续作、改编、外传、配乐关系分别建 `sequel_of` / `adaptation_of` / `spin_off_of` / `soundtrack_of` |
| 动画 | Work + 有证据的分集 ContentUnit/Expression；真实蓝光/DVD/数字版建 Release、盘建 Medium、收录位置建 Track。盘数不生成“盘作品” |
| 音乐 | 单首乐曲建 `Work`（`creation_form="song"`），单曲/EP/专辑企划建独立 `Work`（`single` / `ep` / `original_album` / `doujin_album` / `soundtrack` / `compilation_album`）并经 `includes` 包含各首 `song` `Work`；具体录音 `Expression` 归属对应 `song` `Work`。发行 `subjects` 覆盖专辑（`primary`/`compilation`）及实际收录歌曲（`track_work`），CD/黑胶/精选复用同一录音；MV（`music_video`）/现场特典盘建真实载体与表达 |
| 图书/漫画 | 有目录证据才建 ContentUnit；单行本/精装/电子版各自 Release。章节表达跨版复用，页码留在本版 locator；整本/章节原文与译文用表达组成和 translation_of 关联，实际出版顺序走 Track/contents |
| 演出/展会 | 演唱会、巡演、即卖会建顶层 `Event`（巡演经 `includes` 聚合各场 `Event`），出演者挂 `performed_by`/`voiced_by` 等署名，现场录音 `Expression` 建 `recorded_at -> Event`，会场首发盘 `Release` 建 `released_at -> Event` |

电影本体与同名 OST 都可能是 Work；按内容、责任主体与来源区分，标签不单独判身份。仅重排/定位变化复用内容，真实章节拆合或内容修订再区分 ContentUnit/Expression。

用户要求核对时可参考[核对清单](qa-checklist.md)，无需在普通编辑前执行；事实依据见[来源说明](source-policy.md)。
