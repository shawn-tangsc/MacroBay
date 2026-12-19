# sentiment（寅虎 · 情绪交易所）

情绪面能力包：恐惧贪婪与期权偏斜的解析、存储、读数、触发规则、作业、界面、文案与寅虎技能。

## 管什么 / 不管什么

- **管**：恐惧贪婪源项解析（`sources/alternativeFearGreedParser.ts`）、期权偏斜取数与计算（`option-skew/`）、
  DVOL/VIX/BTC 窗口收益纯读口（`volatility/`）、两个 JSON 存储与 Dvol store（`store/`）、恐惧贪婪触发规则与
  工作记录内容（`analysis/`）、期权偏斜采集 runtime 与装配（`jobs/`）、设置界面（`settings/`）、看板恐贪卡与
  殿详情（`ui/`）、两语码表（`i18n/`）、寅虎技能（`skills/fear-greed/`）。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`）；产品看板布局、导航、角色名册与
  分析编排（`analysisSessionProfiles.fearGreed` / `analysisFearGreedWork` / run/orchestrator）；跨能力聚合读口
  `public-query/*`（`sentimentOptionsCardQuery`、`fearGreedSnapshotQuery`、`fearGreedDailyPoints`、
  `sentimentOptionsCardPolicy`）；options-expiry 标准表与月排期存储（`capabilities/event-watch`）。

## 入口

- **运行时入口**：`index.ts`，只导 `.ts`（不含 `.tsx`/CSS）。导出解析器、契约、存储、取数客户端与计算器、
  触发规则、工作记录内容、jobs 装配、manifest 与 agent 声明。
- **渲染层入口**：`@capabilities/sentiment/ui`（`ui/index.ts`），导出卡片、仪表、详情注册、设置组件与读口
  hook/客户端；跨根只走这个入口（G3）。
- **浏览器安全纯值入口**：`@capabilities/sentiment/browser`（`browser.ts`），导出产品契约/常量、纯读口与
  两语码表查表；不拖 `node:*` 或 React。
- **能力包声明**：`capability.manifest.ts`（version 2）
  - `agents`：寅虎（lead，`zodiac-tiger`，技能 `fear-greed` + `plain-speech`；显示元数据与产品
    `contracts/agentRoles.ts` 对齐，漂移由产品侧 `sentimentPackageManifest.test.ts` 钉住）。
  - `sources`：`alternative-fear-greed`（站点 `alternative-me`）与 `deribit-options`（站点 `deribit`）。
  - `settings`：`fear-greed-sources`（恐惧与防跌溢价），绑定两条源项，组件经 `ui/index.ts` 同名转出。
  - `entrypoints`：`get_fear_greed_snapshot`、`get_sentiment_options_card`（`public`；跨能力聚合读口不认领）。
  - `cards`：`sentiment-options` → `./ui/market-sentiment/SentimentOptionsCard`。
  - `surfaces`：`fear-greed-detail`（`drawer`，`primary`；内容由 `registerFearGreedDetail` 注册到平台殿抽屉）。
  - `texts`：`./i18n/index.ts`。

## 布局与依赖

- `contracts/`：查询/期权/波动率/工作记录形状，`fearGreedLabels` 五档词，options-expiry 写端口（未绑抛
  `options-expiry-write-port-unregistered`；产品在 `optionSkewPortBindings` 绑定现有实现，到期条件 = event-watch
  公开写口后删除端口与绑定）。
- `option-skew/`、`volatility/`、`sources/`：取数、解析、纯读口；`readBtcWindowReturn` 的 `readDayClose` 仍由
  调用方注入。
- `jobs/`：采集 runtime 与装配；`productId`/`jobId` 由产品薄壳注入，包内不写产品 id。
- `settings/`：fear-greed 两格源项配置（开关、采集频率档；写口走 `invokeRegisteredMethod`，不写产品 id、不引
  `node:*`）。旧设置入口本轮不切换（S10 才切）。
- `ui/`：`market-sentiment/`（恐贪卡与图表、偏斜、仪表、详情）、`read/`（读客户端、hook、看板模型）。
- `i18n/`：两语码表；产品旧键删除后，产品宿主经 `browser` 入口的 `sentimentText` 或 `useProductOrSentimentTextKey`
  回退到同一份句子。
- `skills/fear-greed/`：寅虎技能与四段输出契约用例。

## 共享文件待殿开发落

- `products/market-intelligence/contracts/agentSkills.ts`：`'fear-greed-skill-v1'` 的 `module` 改为
  `'@capabilities/sentiment/skills/fear-greed'`。
- `electron-builder.yml`：增加 `- from: capabilities/sentiment/skills` / `to: skills/capabilities/sentiment`
  （打包守卫当前同时报 briefing / macro-research / market-watch / sentiment 四包待补）。
- `productText.ts` / `workLog.ts`：删除已迁入本包的 sentiment 专属键（见交付清单）；宿主回退已就位。

维护者：殿开发。
