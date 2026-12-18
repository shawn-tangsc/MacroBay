# market-watch（子鼠 · 行情观察台）

行情观察能力包：行情源解析、市场结构指标分类与市场结构影响规则，以及子鼠（`zodiac-rat`）的角色声明
与技能（随整包搬迁进入）。

## 管什么 / 不管什么

- **管**：Binance 现货行情解析、CoinGecko 行情解析、市场结构指标分类与市场结构影响规则等
  （G11-4 从 `data-sources` / 判读层迁入后由本包直出）；后续行情/跨资产观察的读数与采集域。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；判读层 canonical（`classifyMarketStructureMetric` / `evaluateMarketStructureRules` 目前
  仍真源在 `@capabilities/intelligence`，本包入口只转出）；产品页面挂载、看板布局、产品文案表、
  IPC/装配与角色名册（C3 前仍在产品）；其它能力包的域。

## 入口与现状

- 唯一公开入口：`index.ts`（主进程/服务）。
- 当前为 **G11-1 阶段 1 的过渡态**：目录已建，`index.ts` 仍转发旧实现，行为零变化：
  - `parseBinanceSpotMarketPayload`、`normalizeCoingeckoUpdatedAt` / `parseCoingeckoGlobalPayload`
    （从 `@capabilities/data-sources` 的 parser 文件转出）；
  - `classifyMarketStructureMetric`、`evaluateMarketStructureRules`
    （从 `@capabilities/intelligence` 转出）。
- 当前尚无 `capability.manifest.ts`、`agents/`、`skills/`、`ui/`，包内除本 README 与 `index.ts` 外暂无
  已迁入文件。
- 顶层 `settings/` 归**本包全部设置界面**（按 §3.4.4）：行情源项配置（quotes 美元/黄金各主备格等）；只在渲染层用，公开组件经 `ui/index.ts` 转出；随 `ui/` 与源项迁入一并建。

## 待搬

`binanceSpotMarketParser`、`coingeckoMarketParser`、`marketStructureMetricClassifier`、
`marketStructureImpactRules`（G11-4 搬入后改为本包直出，并删 data-sources 旧实现与临时桥）；
`capability.manifest.ts` 与子鼠 lead agent 随整包补。

维护者：殿开发。
