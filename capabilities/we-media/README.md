# we-media（新闻编辑部 · 巳蛇）

发帖板块的能力包：按当前的新闻与热点生成可直接发出的帖子。巳蛇（`zodiac-snake`）是主代理人，
白鳞 / 青鳞 / 墨鳞 / 金鳞 / 银鳞 / 苍鳞是它的六只小弟（`owner: zodiac-snake`，`groupKind: owner`，同在
「巳蛇 · 新闻编辑部」组里）。

本包只做「生成一帖 — 审 — 发 — 记录」这一条线的业务与它自己那两张详情页；装配（`bootstrap` /
`wire*`）、产品文案与新闻库的落库实现都留在产品侧，通过端口注入。包内**不 import 任何产品代码**，
产品也不能深引包内文件，只能走下面两个公开入口。

## 目录总览

| 目录 | 放什么 |
|---|---|
| `contracts/` | 发帖形状与纯解析（帖子、交付字段、开工卡、贴单快照、结论投影、卡片留痕）＋端口声明 |
| `workflow/` | 生成流水线（11 步工作流本体、命名、推送内容、判读、时效闸、收尾、改稿、重启扫、兜底收口） |
| `records/` | 落库与回写（发布写回、死账扫） |
| `entry/` | 装配期接线（记录读口 `registerPostRecordReader`、`wirePostBoard`、`wirePostRevise`、`wirePostGenerationStack`、`submit_delivery` 端口） |
| `groups/` | 一帖一群的请求与回执约定（`publishGroupRequest`：群名、公告、开场、回执解析） |
| `store/` | 帖子库三张表的落库与写口（`publishBoardStore` / `publishBoardOpenedPost` / `publishBoardMigrations`） |
| `ipc/` | 发帖记录只读 IPC 的**处理逻辑**（productId 与方法名由产品装配绑） |
| `sources/` | 开场素材整形（`publishKickoffMaterial`） |
| `agents/` | 七条身份行（纯数据，唯一真源）＋角色显示名登记 ＋写手稳定 id |
| `skills/` | 六本技能：`publish-angle` / `publish-write` / `publish-deep-review` / `publish-review` / `publish-playbook` / `publish-material` |
| `ui/` | 渲染层入口 `ui/index.ts`、发帖记录读口端口，以及两张殿详情页（`postRunDetail/`、`postGenerationDetail/`） |
| `tools/` | 本包自己的可重跑运维脚本（不进产品运行时） |
| `settings/` | 本包**全部设置界面**（今天无独立设置面，预留；出现设置时按 §3.4.4 建）：只在渲染层用，公开组件经 `ui/index.ts` 转出 |
| `capability.manifest.ts` | 能力包声明（纯数据入口，同时是产品角色表的反向数据源） |

## 逐个目录

### `contracts/` —— 发帖形状与纯解析（不碰运行时、不碰界面）

| 文件 | 管什么 |
|---|---|
| `publishBoard.ts` | 发帖看板的状态与记录契约：数据层 10 个值、界面只见七态，经 `toBoardState()` 投影 |
| `postGenerationItems.ts` | 「生成帖子」按项收的解析：只按行首项名匹配，命中不到就是 undefined（详情画「未记录」，不猜） |
| `postGenerationPost.ts` | 「生成帖子」正文切分：手机推送与殿详情共用同一处，只按结构标记切不判内容 |
| `postGenerationDeliveryFields.ts` | 每一棒交付要留的结构化字段：`submit_delivery` 与记录回读共用这一张表，不在工具/业务/界面各写一份键名 |
| `postCardTraces.ts` | 开工卡（一行一项，缺项 null）的解析与类型 |
| `cardTraces.ts` | 开工卡里论证与心情两项「为什么写成这样」的留痕解析 |
| `postRunOutcome.ts` | 「这一单成没成」的唯一投影（殿列表那一行与抽屉结论同源） |
| `postRunSource.ts` | 发帖记录的只读快照（帖子、这一版留痕、投递尝试），两库合并读、不复制 |
| `postRunSourceReader.ts` | 发帖记录读口 `requestKey → PostRunSource` 的登记与读取 |
| `postRunSourceIpcMethods.ts` | 发帖记录只读 IPC 的方法名契约（只写方法 id，实际路由由平台查生成表） |
| `oxDivisionIpc.ts` | 丑牛事业部成员名单只读 IPC 的方法名与结果类型（成员类型借用 `@capabilities/event-watch/browser`） |
| `workLogPort.ts` | 工作记录端口声明（写一版／读一条链／翻一页），行形状取自 `@platform/agent-hall` |
| `versionedAppend.ts` | 写下一版的薄壳：直接从 `@platform/agent-hall/runtime/versionedAppend` 转出 |
| `postBoardPort.ts` | 帖子库只读端口：读口形状与包内 `store/publishBoardStore.ts` 结构匹配，不把整只 store 暴露给只读调用方 |
| `newsPort.ts` | 新闻 id 与细判读素材端口（产品读口注入，能力包不直读新闻表） |
| `copyPort.ts` | 开场素材整形的读者可见句子端口（产品 `newsInterpretationTemplateText` 注入） |
| `actorDeclaration.ts` | 按 actorKey 取工作记录声明：从平台 `registerActorDeclarations` 取，不读产品 `workLogActors` |

### `workflow/` —— 生成流水线（不碰界面；多数纯函数或端口驱动的服务）

| 文件 | 管什么 |
|---|---|
| `postGenerationWorkflow.ts` | 11 步群任务流水线本体（初判 → 素材单 → 三候选 → 选观点 → 开工卡 14 项 → 大纲 → 审卡 → 正文 → 审正文 → 标题 → 审标题 → 收口推手机）；留痕挂巳蛇名下 |
| `postGenerationGoal.ts` | 群开场词（素材 + 申猴判读 + 11 步说明），不写 `@` 避免误唤醒 |
| `postGenerationMaterial.ts` | 从现有新闻库捞一条最新可用素材（正文可用、≥400 字等口径）；含 `node:sqlite` 直接判定读口 |
| `postGenerationJudgement.ts` | 第 ⓪ 步取申猴对这条新闻的判读（调只读工具取已落库内容，不现问） |
| `postGenerationStaleGate.ts` | 建群前的时效闸：超时效就写 refused 记录，不再先建空群 |
| `postGenerationNaming.ts` | 取名与降噪的纯函数：群名对象裁剪、末尾时刻、失败原话去内部码、按名/按序取步骤 |
| `postGenerationStepMarkers.ts` | 交付首行固定标记 → 这一步（同一单巳蛇/写手各出现多步，按标记认步） |
| `postGenerationTraceFields.ts` | 「交付即落库」的结构化字段解析（开工卡/大纲/回执等，每版落库时当场解析，不按 index 猜） |
| `postGenerationRunFields.ts` | 记录里两块形状固定字段（prep／回执快照等）的唯一拼装 |
| `postGenerationPostOf.ts` | 一单的成品快照取法：只从结构化字段来，与 steps 原文、回执、素材分开 |
| `postGenerationReview.ts` | 审稿结论与发布回执的判据（纯判据，不碰运行时与记录） |
| `postGenerationDelivery.ts` | 给运行时的唯一收口出口 `businessFinishOf`（业务判据成立才给结论） |
| `postGenerationFinish.ts` | 收口的唯一决策处（先上报、后兜底） |
| `postGenerationAfterRun.ts` | 跑完之后的收尾（推送结果记账、送达状态那一版） |
| `postGenerationFailure.ts` | 失败「为什么」那一句（不写「卡在 谁」这种不是原因的话） |
| `postGenerationDeadline.ts` | 这一单多久算认输的业务判断（总时限／无进展／兜底上限） |
| `postWorkflowTimeouts.ts` | 成稿工作流的时限与步骤名（`POST_STEP_LABELS`） |
| `postGenerationNotifier.ts` | 生成结果的手机推送内容（只出 draft；`eventTypeId`/`producerId` 由产品提交口补） |
| `postGenerationGroupPost.ts` | 从群里已交的那几棒按交付标记拼成品（兜底收口用） |
| `postGenerationFallbackFinish.ts` | 小道童兜底收口时的记录写入（同一 workKey，写时以最新版为底合并；不写稿、不改稿） |
| `postGenerationRestartSweep.ts` | 启动时把上一进程没跑完的 postgen 单明白地标成失败（「应用重启，单没走完」） |
| `postGenerationRecordWrite.ts` | 写下一版的唯一口：`appendMergedVersion`（写这一刻读最新一版为底合并，撞号重读重试） |
| `postGenerationRevise.ts` | 续单改稿运行时：读者原话回原群后盯到审稿结论、写第 N+1 版、推改版 |
| `postGenerationRevisionWake.ts` | 续单改版叫醒祖师爷（失败留 `revise.wake='pending'`，启动补叫醒） |

### `records/` —— 落库与回写

| 文件 | 管什么 |
|---|---|
| `postPublishWriteBack.ts` | 发布成功 → 把成品写回这一单的记录（更新 `payload.post` 与结论所依据的字段） |
| `staleWorkSweep.ts` | 死账清单的只读一半：从殿折叠行找 `running` 且超 30 分钟的行，交调用方按事实补终态 |

### `entry/` —— 装配期登记

| 文件 | 管什么 |
|---|---|
| `registerPostRecordReader.ts` | 记录读口／改版频道上下文／待发改版草稿／改版投递结果的装配（写回只走写时合并的口） |
| `submitDeliveryPorts.ts` | `submit_delivery` 的产品侧语义：11 个交付标记、标记→步名、留痕字段表、短号派生 |
| `wirePostBoard.ts` | 发帖台接线：打开帖子库、接发布记账 hook、发送者头、死账只读口、写终态端口、殿详情只读口（不注册 workflow） |
| `wirePostRevise.ts` | 续单改稿运行时的接线：同一群里盯审稿结论、写第 N+1 版、叫醒祖师爷（失败留 `wake=pending`） |
| `wirePostGenerationStack.ts` | 记录读口＋续单改版＋兜底监看常驻三件套的装配（同一份 workLog 起一条发帖栈） |

### `groups/` —— 一帖一群的请求与回执约定

| 文件 | 管什么 |
|---|---|
| `publishGroupRequest.ts` | 发帖群默认值：`发稿·` 前缀与群名规则、群成员默认表（巳蛇＋六个写手，名字从本包 `agents/roles` 取）、公告七问、brief 边界、开场与回执解析、设公告／开场执行器 |

### `store/` —— 帖子库落库与写口

| 文件 | 管什么 |
|---|---|
| `publishBoardStore.ts` | 发帖看板三张表＋投递尝试表的 schema 与写口（判「能不能存」，不判「写得好不好」；对外状态只走 `toBoardState()`） |
| `publishBoardOpenedPost.ts` | 「开单即落行」三个写口：建行、推进状态、发布时补全 v1 版本（抽出来只为体积） |
| `publishBoardMigrations.ts` | 老库补列迁移（circle/group/writer 列等） |

### `ipc/` —— 发帖记录只读 IPC 的处理逻辑

| 文件 | 管什么 |
|---|---|
| `postRunSourceIpc.ts` | `createPostRunSourceIpcHandler`：请求校验、读口未注入回 `unavailable`、读失败回 `unreadable`；产品只负责用 `productId`＋方法名注册它 |

### `sources/` —— 开场素材整形

| 文件 | 管什么 |
|---|---|
| `publishKickoffMaterial.ts` | 把素材（标题/正文/出处/时间）整形成开场素材段；文案经 `copyPort` 注入，不抄产品文案 |

### `agents/` —— 身份行与角色名

| 文件 | 管什么 |
|---|---|
| `roles.ts` | **七条身份行（纯数据，唯一真源）**：巳蛇 + 白鳞/青鳞/墨鳞/金鳞/银鳞/苍鳞。不 import 任何实现、不读环境、不做判断；产品只从本包公开入口读取 |
| `agentDirectory.ts` | 角色显示名／emoji 的装配期登记与查询（`registerPostAgentDirectory` / `postAgentInfoOf` / `postAgentIdByTitle` / `isPostAgentName`） |
| `writerStyles.ts` | 稳定 id：`SNAKE_ACTOR_KEY`、`POST_WRITER_ID_BY_STYLE`（只放 id，不抄显示名） |

### `skills/` —— 六本技能（按包内技能根加载，打包后 `resourcesPath/skills/capabilities/we-media/<id>/SKILL.md`）

| 技能 | 谁用 | 管什么 |
|---|---|---|
| `publish-angle/SKILL.md` | 白鳞 · 选题 | 读一条已分圈、判过重要度的消息，回答值不值得写；值得时给观点候选 |
| `publish-material/SKILL.md` | 苍鳞 · 素材 | 把要写的东西整理成素材单（事实、原文、读数、出处、传导、失效条件），七项按能力清单取数 |
| `publish-write/SKILL.md` | 青鳞/墨鳞/金鳞 | 写文章的操作手册：动笔前做什么、怎么写、怎么收、交稿前查什么 |
| `publish-playbook/SKILL.md` | 写手与审稿人 | 观点评论方法论母本（结构以它为准，不复制细则） |
| `publish-review/SKILL.md` | 巳蛇 · 审稿 | 发出去之前过一道：事实、逻辑、人话、平台形态、标题与首句，给过或退 |
| `publish-deep-review/SKILL.md` | 银鳞 · 深评 | 深评写法（跨时点长文：为什么／怎么传导到钱／什么情况下我错） |

技能目录名就是裸 skill id（不带 `we-media/` 前缀），角色表里 `skillIds` 用的也是它；包名由
`agentSkills.ts` 的 `module` 解出，挂出来的技能名不变。

### `ui/` —— 渲染层入口与两张殿详情页

| 文件 | 管什么 |
|---|---|
| `ui/index.ts` | **渲染层唯一公开入口**（`@capabilities/we-media/ui`）：转出纯形状/纯解析（项名表、结论投影、解析器）、两个详情内容组件、`registerSnakeHallDetailContent`、`registerPostAgentDirectory` 与读口注入端口；不转出 node-only 模块 |
| `ui/postDetailClient.ts` | 详情页的发帖记录读口（渲染层端口）：产品页面模块挂载时 `setPostDetailClient(...)` 注入；没注入＝读不到，走 `unavailable` 分支 |
| `ui/read/postRunSourceClient.ts` | 发帖记录只读渲染层客户端：走平台 `invokeRegisteredMethod`，方法名取 `postRunSourceIpcMethods.ts`；读不到抛具名原因 |
| `ui/read/oxDivisionClient.ts` | 丑牛事业部成员名单渲染层读客户端：方法名取 `oxDivisionIpc.ts`，成员类型取 `@capabilities/event-watch/browser`；读不到抛具名原因 |
| `ui/postRunDetail/PostRunDetailBody.tsx` | 老发稿单（`askbot:`）的殿详情页；**设计定稿**，哈希钉在 `postRunDesignFreeze.test.ts` |
| `ui/postRunDetail/postRunDetailModel.ts` | 抽屉数据模型：把殿记录与帖子库记录合成一屏要画的东西（未记录分 `field`／`run` 两种） |
| `ui/postRunDetail/postRunDetailText.ts` | 详情页文案表（`POST_RUN_TEXT`、`RECEIPT_ITEMS`） |
| `ui/postRunDetail/postRunRows.tsx`、`PostRunCopy.tsx` | 详情页的行与文案零件 |
| `ui/postRunDetail/postRunDetail.css` | 两页共用的唯一一份 `post-run__` 样式表；哈希钉在 `postRunDesignFreeze.test.ts` |
| `ui/postRunDetail/registerSnakeHallDetail.tsx` | 殿详情注册：按 workKey 前缀把 `askbot:` 分派到老发稿单、`postgen:` 分派到生成帖子，否则回落殿默认 |
| `ui/postGenerationDetail/PostGenerationDetailContent.tsx` | 「生成帖子」（`postgen:`）的殿详情页：正文 → 状态条 → 过程 → 开工前 → 产物 → 群与协作 → 发布 → 失败四件 |
| `ui/postGenerationDetail/postGenerationDetailParts.tsx`、`postGenerationStatus.ts` | 生成帖子详情的分区零件与状态上色 |

### `tools/` —— 可重跑运维脚本（不进产品运行时）

| 文件 | 管什么 |
|---|---|
| `migrate-publish-short-ids.mts` | 把误落成 4 位短号的 `publish_post.id` 迁回完整 requestKey：改前备份、单事务改三张表、幂等跳过、改后孤儿对账。数据目录只认 `--data-dir <目录>` 或 `MACROBAY_DATA_DIR`，没给就报用法退出（不拼任何产品路径）；用法 `pnpm exec tsx capabilities/we-media/tools/migrate-publish-short-ids.mts --data-dir <目录> [--dry]` |

### `capability.manifest.ts` —— 能力包声明（纯数据入口）

`weMediaCapabilityManifest`：`id: we-media`、`version`、`name`（中英）、`dependsOn: ['intelligence']`、
`agents`（7 条，从 `agents/roles.ts` 派生）、`entrypoints: [{ id: 'generate_post', access: 'public' }]`、
`surfaces: [{ id: 'post-run', kind: 'drawer', primary: true }]`（详情页经平台详情注册表 overrides 表分派，
不写 `component`）。`texts` 暂不声明（文案仍留产品 `productText`，由注入解析器给组件）。
**这个文件是产品角色表反向读取的纯数据入口**：G3 已放行，只许被 import 类型/常量，不许 import 实现。

## 两个公开入口

- `index.ts`：主进程/服务用。**不许导出 `.tsx` / CSS**。会带 `node:sqlite`（判读读口），渲染层不许静态引它。
- `ui/index.ts`：渲染层用（`@capabilities/we-media/ui`）。除组件外只转出纯形状与纯解析。

包内**任何文件不许引用自己的 `ui` 入口**（防止自引用环；`entry.test.ts` 走遍包内源码守着）。

## 端口（能力包不 import 产品）

| 端口 | 谁注入 | 没注入时 |
|---|---|---|
| `contracts/workLogPort.ts` 工作记录 | 装配根（产品 `workLogStore`） | 写不进去，调用方如实报错 |
| `contracts/postBoardPort.ts` 帖子库读口 | 本包 `store/publishBoardStore.ts`（结构匹配，谁调谁传） | 读不到 ≠ 没有：读口抛/回 unavailable |
| `contracts/newsPort.ts` 新闻 id 与细判读素材 | 产品新闻读口（`askbot/postNewsReadAdapter`） | `read-failed`，不编素材 |
| `ui/postDetailClient.ts` 发帖记录读口（渲染层） | 产品 `zodiacHallDetailModules.ts`（`createWorkLogClient()`） | 详情走 `unavailable`，不画成「没有这一单」 |
| `agents/agentDirectory.ts` 角色显示名 | 产品角色表（`allAgentRoles` 装配期投影） | 查不到 → 「不在名册里」分支 |
| `contracts/copyPort.ts` 开场文案 | 产品 `newsInterpretationTemplateText` | 抛 `we-media-wiring-missing` |
| `contracts/actorDeclaration.ts` 工作记录声明 | 平台 `registerActorDeclarations`（装配期注册产品 `workLogActors`） | 查不到声明 → 调用方如实报缺 |
| 推送事件 id / 生产者 id | 产品提交口（`wireAskBotWorkflows`） | 不推送；静态生产者门禁只认产品侧键表 |

## 今天仍留在产品侧（有到期条件）

- **装配**：`bootstrap.ts`、`wireAskBotWorkflows`（产品注册接线：角色表、文案、通知 eventTypeId/producerId 与 news 线一起接）。
- **新闻判读四跳**：`newsWorkflow` / `wireNewsWorkflow`（只做申猴新闻判读编排，属 intelligence；不硬塞 we-media）。
- **平台群件转发壳**：`groupCreate`（只转发 `@platform/ai/agent/capabilities/group`，无 we-media 业务）。
- **`chiefActionWorkLog`**（hall 批）；**`workLogAppendNext`**（产品侧薄壳，C8 删）。
- **新闻读口适配**：`askbot/postNewsReadAdapter`（今天仍由产品注入，端口指向 `@capabilities/intelligence` 是 G11-5 到期条件）。
- **文案**：`productText` 表（过渡期由注入解析器给组件，§11.4.5）。
- **发帖页挂载位**：`zodiacHallDetailModules.ts`（注入记录读口与角色显示名）。
- **产品侧保留的详情测试**：`PostRunDetailBody.test.tsx`（断言真实产品文案，经公开入口的集成测试）、
  `registerSnakeHallDetail.test.tsx`（只留分层断言：`zodiacHallDetailDefaults` 不含业务类型）。
- **`product.manifest.ts` 的 `capabilities` 数组与 `texts` 声明**：属 C 阶段（`ProductManifest` 今天没有 `capabilities` 字段）。
- 身份行已搬进本包：产品与平台从 `@capabilities/we-media/capability.manifest` 取
  `weMediaLeadRole` / `weMediaDeputyRoles`，产品表不再自己定义这 7 行。

## 守卫与用例

- `platform/product-registry/dataLayerBoundary.test.ts`：分层方向（G2/G3/G5/G6），G3 放行 `capability.manifest.ts` 纯数据入口。
- `platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.test.ts`：包内技能根与跨根同名技能。
- `scripts/release/capability-skills-packaging.test.mjs`：`electron-builder.yml` 每包一条显式 `extraResources`（正反向）与禁止通配。
- `products/market-intelligence/contracts/weMediaPackageManifest.test.ts`：包声明与产品角色表逐项一致、产品表不再自己定义 7 行。
- `capabilities/we-media/entry.test.ts`：入口纯度（`ui` 传递依赖无 node-only；包内不许引用自己的 `ui` 入口）。
- `ui/postRunDetail/postRunDesignFreeze.test.ts`：`PostRunDetailBody.tsx` 与 `postRunDetail.css` 的设计冻结 sha256；CSS 唯一份（扫能力包 `ui/` 与产品殿目录）。
- `ui/postRunDetail/postGenerationDetail.guards.test.tsx`：两页的类名白名单（只用 `post-run*`）。
- 包内各 `.test.ts(x)`：契约解析、流水线叶子、详情渲染（`registerSnakeHallDetail.render.test.tsx` 等）。
