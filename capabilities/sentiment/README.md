# sentiment（寅虎 · 情绪交易所）

情绪面能力包：恐惧贪婪等情绪读数的解析与五档口径，以及寅虎（`zodiac-tiger`）的角色声明与技能
（随整包搬迁进入）。

## 管什么 / 不管什么

- **管**：情绪面读数解析（`alternativeFearGreedParser`，G11-4 已从 `data-sources` 迁入本包直出）、
  fear-greed 两格的源项配置（`settings/FearGreedSourcesSettings.tsx`）、情绪域的五档口径与后续读数/采集域。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；产品页面挂载、看板布局、产品文案表、IPC/装配与角色名册（C3 前仍在产品）；其它能力包的域
  （衍生品包的 `SentimentBucketPolicy` 现暂由产品同值注入，本包建包后改由本包提供绑定来源）。
  期权偏斜的采集作业（`option-skew`）与卡片等 UI 仍在产品，C6 再随域搬入。

## 入口与现状（2026-12-19，S5）

- **运行时入口**：`index.ts`（主进程/服务）。转出 `parseAlternativeFearGreedPayload`、manifest 与 agent 声明；
  不含 `.tsx`/CSS，也不 import/export `settings/`（G15″）。
- **渲染层入口**：`@capabilities/sentiment/ui`（`ui/index.ts`）。转出设置组件 `FearGreedSourcesSettings`
  与模型类型；跨根只走这个入口（G3）。
- **能力包声明**：`capability.manifest.ts`（version 1）：
  - `agents`：寅虎（lead，`zodiac-tiger`，红色，order 300，无小弟）；显示元数据与产品
    `contracts/agentRoles.ts` 对齐（漂移由 `sentimentPackageManifest.test.ts` 钉住）。
  - `sources`：`alternative-fear-greed`（站点 `alternative-me`，解析器已在本包 `sources/`）与
    `deribit-options`（站点 `deribit`，最小声明；期权偏斜解析/采集仍在产品，C6 搬入）。
  - `settings`：`fear-greed-sources`（恐惧与防跌溢价），绑定上面两条源项，组件
    `./settings/FearGreedSourcesSettings.tsx`，经 `ui/index.ts` 同名导出，供 settings-hub 生成装载表。
  - `texts`：`./i18n/index.ts`（本批承载设置面两语码表）。
- **`settings/`**：本包全部设置界面。本批只有 fear-greed 两格（`fear-greed:index` 恐惧与贪婪 →
  `alternative-fear-greed`、`fear-greed:skew` 期权偏斜 → `deribit-options`）：格级开关（写
  `intelligence.setCellEnabled`，开启时同写 `intelligence.setCellSelection`）、采集频率档
  （写 `intelligenceSources.saveProfile`，payload 走 `toSaveProfileInput` 与旧屏一致）、源未开启时的
  跳配置入口由宿主注入 `onOpenSourceConfig`（S10 接线）。读写经平台 `invokeRegisteredMethod` 查生成路由表，
  不写产品 id、不引 `node:*`。旧设置入口本轮不切换（S10 才切）。

## 待搬

- **fear-greed 技能**：`products/market-intelligence/agents/skills/fear-greed/SKILL.md` 仍留产品根；
  它需要同时改共享表 `contracts/agentSkills.ts` 的 `module` 行与 `electron-builder.yml` 的
  `capabilities/sentiment/skills` 条目。共享表正由并行线编辑，本批不抢写；搬入后再补 manifest `agents[].skills`。
- 期权偏斜域（`option-skew` 18 + `volatility` 5，含 2 处日历 import，等 `event-watch` 收口后的 C6）；
  恐贪卡与偏斜详情 UI；情绪五档口径的绑定实现；`texts` 扩展到其余域。

维护者：殿开发。
