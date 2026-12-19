# market-watch（子鼠 · 行情观察台）

行情观察能力包：行情源解析、行情读数与存储、跨资产观察、K 线与背离，以及子鼠（`zodiac-rat`）的角色声明
与技能（随整包搬迁进入）。

## 管什么 / 不管什么

- **管**：Binance 现货行情解析、CoinGecko 行情解析；行情源（Twelve Data 合成美元/黄金系、RealMarketAPI
  真实美元指数）；`macro-market` 行情半的采集/快照/存储/拒绝；跨资产（`cross-asset`）读口与运行期；
  `market-candles` 服务；`divergence` 查询；以及这些读口/运行期依赖的纯策略/信号闭包。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；**判读规则引擎与规则文件**（`classifyMarketStructureMetric`、`evaluateMarketStructureRules` 等
  市场结构指标分类与影响规则全留 `capabilities/intelligence/judgement/`，按架构师 §3.4.3 裁决，
  域包不拥有判读规则，本包不转出）；`macro-market` 宏观序列半（rates/daily/treasury 登记与
  `macro-rates/*`，归 `capabilities/macro-research`）；产品页面挂载、看板布局、产品文案表、
  IPC/装配与角色名册（C3 前仍在产品）；其它能力包的域。

## 入口与现状

- 运行时入口：`index.ts`（主进程/服务，只导出服务与契约，不导 `.tsx`/CSS）。
- 渲染层纯值入口：`browser.ts`（按传递闭包只收无 `node:` 的契约/纯判据/纯策略；渲染层可达的产品
  旧路径转发壳指向这里）。
- 渲染层组件入口：`ui/index.ts`（卡片与设置组件，随后续批次补）。
- 已经落地的层（W2，2026-12-19）：
  - ① 契约/声明：`capability.manifest.ts`、`agents/roles.ts`、五份纯契约在 `contracts/`；
  - ② `macro-market` 拆分：bar 族在 `macro-market/marketQuoteSeries.ts`，宏观序列三族留给
    `macro-research`；
  - ③ 存储：`macroMarketStore`（`macro-market.sqlite`，retention 只剪 bar 族）在 `macro-market/`；
  - ④ 取数/parser/对外读口：`macroMarketPolicy/Collector/RequestPlan/Returns/Live`、`twelveDataTimeSeries`、
    `dollarIndex*`、`realMarketApi*`、`goldLive*`、`dashboardFeedStatusQuery`、`macroMarketSnapshotQuery`、
    `macroLegSession*`、`sourceRefusal*`、`cross-asset` 读口与运行期、`market-candles` 服务、`divergence`
    查询，以及 `sources/` 下的两支行情 parser。
  - ⑤ 触发/jobs/记录（叶子）：`signals/` 规则名与腿恢复/换档确认、`store/` 市场状态记录表、
    `jobs/marketStateWeeklyRegimeJob`；未搬的信号/触发器仍卡在产品分析编排契约或通知键上。
  - ⑥ UI/文案/卡片：跨资产面板、背离面板、跨资产图表/展示纯模块、`DashboardCellState` 等
    进 `ui/`；两语文案表 `i18n/`（`crossAsset` / `divergence` 及设置文案）；读口客户端类型
    在 `ui/readingClients.ts`，挂载处注入。
  - ⑦ agents/skills：`market-state` 技能在 `skills/market-state/`，`manifest.agents` 已挂
    `skills: ['market-state']`。
  - ⑧ 收口：`manifest.settings` 声明 `quotes`（美元/黄金主备四格源项配置，`settings/`），
    `manifest.cards` 声明 `cross-asset-observation`，`texts` 指向 `i18n/`，生成注册表已同步。
- 产品旧路径留转发壳（`macro-market/`、`cross-asset/`、`market-candles/`、`divergence/`、`signals/`、
  `analysis/` 等被搬走的文件），其它消费方这一轮未改，C8 删旧时删壳。
- `settings/` 按 §3.4.4 只放本包全部设置界面，公开组件经 `ui/index.ts` 转出；旧设置入口/旧抽屉
  这一轮不切换，待 S10 统一收口。界面可见面由界面设计复签。

维护者：殿开发。
