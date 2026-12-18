# intelligence（申猴 · 情报黑市）

情报这条线的能力包：新闻舆情的判读、存储、自动分析与升级触发，广场热点采集与巡榜，
以及申猴（`zodiac-monkey`）与青尾 / 墨尾两只小弟的声明和 `news-sentiment-analysis` 技能。

## 管什么 / 不管什么

- **管**：判读层（`judgement/` 的评分、聚类、标的关联、影响规则、源分类器与条目标签）、判读产物形状
  （`schema/`）、新闻情绪域本体（`news-sentiment/`）、广场热点域（`square-hot-topics/`）、
  新闻/热点的共享契约与端口类型（`contracts/`）、判读流水线快照与素材存储（`store/`）、
  渲染层入口（`ui/`）、agent 声明（`agents/`）与 `skills/news-sentiment-analysis`。
- **不管**：站点级源目录、凭据、限额、源健康（`capabilities/data-sources`，且底座不许反向 import 本包）；
  其它能力包的域（日历、宏观、行情、情绪、资金、合约、日报等）；产品页面挂载、看板布局、产品文案表、
  IPC/引导装配、通知事件键、角色名册（C3 前仍是产品 `contracts/agentRoles.ts` 运行时名册，双轨）；
  平台 AI 运行时、调度与通知基础设施。
- **留底座的过渡转发**：`intelligenceLayer` / `intelligenceRelevanceScope` 两组 schema 的 canonical
  在 `@capabilities/data-sources`（采集底座内部仍在用，搬入会触发 G11 反向依赖）；`index.ts` 末尾
  只保留 **13 个**过渡转发（7 个类型 + 6 个值/类型），只转发、不在这里定义第二份形状，G11 收口时收回。

## 布局与入口

| 位置 | 放什么 |
|---|---|
| `index.ts` | 运行时唯一公开入口（主进程/服务/能力）：以本包直出符号为主，末尾是上述 13 个留底座过渡转发；不带 `.tsx`/CSS |
| `ui/index.ts`（`@capabilities/intelligence/ui`） | 渲染层入口：只从无 node 的叶子模块转出渲染层要用的纯符号与类型（窗口常量、`usableTranslatedTitle`、`newsArrivalTemplates`、存储原因码、广场热点摘要槽位等），不经过 `index.ts` 的 node 存储图 |
| `settings/` | 本包**全部设置界面**：舆情源项配置（4 条新闻源行/频率）＋内容处理屏（情绪评分模型开关/模型选择，从产品 `ProcessingSettingsPanel` 迁入）＋设置入口行；只在渲染层用，公开组件经 `ui/index.ts` 转出；按 §3.4.4 在 S2 批建 |
| `judgement/` | 判读层：`impactRules/`（央行/交易所/行业/宏观/微观/监管/状态事件规则）、`sourceClassifiers/`、`sentimentScoring`、`buildSentimentSignals`、`buildAssessmentFromImpacts`、`symbolExposureMatcher`、`clusterResolver`、`intelligenceItemLabels` |
| `schema/` | 判读产物 shape：`intelligenceAssessment`、`intelligenceImpact`、`intelligenceItem`、`intelligenceMetricEvent`、`intelligenceSentiment`、`newsSentiment` |
| `news-sentiment/` | 新闻情绪域本体（当前范围）：设置/开关与 SQLite 存储（表结构、重建、保留期、坏链接退避）、条文抓取与抽取、条目判读与字段评分、幅度与升级/触发策略、到达提醒与通知文案、自动分析读口与触发器、查询/端口适配所需的域函数；含实现与用例 |
| `square-hot-topics/` | 广场热点域（当前范围）：Binance Square 新闻抓取与解析、趋势 payload、采集器/作业/巡榜/批量处理/存储/工具读口与巡榜运行 |
| `contracts/` | 跨域契约：到达提醒句式、材料字段、质量口径、评分配置、端口类型、存储原因码、工作记录内容、广场热点契约与巡榜策略 |
| `store/` | 判读流水线快照（JSON/内存存储）与新闻素材存储/读访问 |
| `agents/roles.ts` | 申猴（lead）+ 青尾 · 取数 / 墨尾 · 提炼（deputy）的包内声明；唯一真源在本包，产品名册双轨对账 |
| `skills/news-sentiment-analysis/SKILL.md` | 随包搬入的申猴技能（内容原样） |
| `capability.manifest.ts` | 能力包声明（纯数据） |

## 现状（2026-12-19）

- `capability.manifest.ts` 仍为 **version 1**：只声明 `id` / `name` / `dependsOn: []` / `agents`。
  `cards` / `sources` / `entrypoints` / `texts` 等字段仍待**最后一批**补齐并同步升 `version`——此刻写它们
  会指向还不存在或未收口的包内文件，校验会红。
- `capability.manifest.ts` 的 `agents` 与产品 `contracts/agentRoles.ts` 仍是双轨：包侧先声明，产品侧
  运行时名册到 C3 才切到注册表；漂移由产品侧 `intelligencePackageManifest.test.ts` 钉住。
- 产品侧仍保留 `service/intelligence/news-sentiment/` 的装配/编排与适配器（例如 `newsSentimentServices`、
  `newsSentimentQuery`、`newsSentimentPortAdapters`）、`intelligenceModule.ts` / `bootstrap.ts` 的接线、
  产品页面/文案表/通知事件键与工作记录声明；这些随后续批次收口，当前不归本包。
- `ui/index.ts` 是渲染层唯一允许的取值入口（G16 要求）：渲染层不得从 `index.ts` 取值或引其传递图，
  因为 `index.ts` 会带 `news-sentiment/` / `store/` 的 `node:*` 存储依赖。

维护者：殿开发（共享文件唯一写者）；本包 `capability.manifest.ts`、`index.ts`、`agents/`、`skills/`
由申猴单写。
