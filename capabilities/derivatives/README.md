# derivatives（戌狗 · 合约赌坊）

永续持仓量与资金费率这条线的能力包：合约域契约与形状、多空比/足迹/清算地图、持仓与资金费率
两域的采集/解析/存储/读口、驾驶舱服务侧（读数拼装与运行期）、持仓说明 skill，以及戌狗
（`zodiac-dog`，无小弟）的声明。

## 管什么 / 不管什么

- **管**：`contracts/`（合约域契约：`footprintDensity`、`longShortRatio`、`liquidationMapReference`、
  `cockpitRisk`、`openInterestHistory`、`openInterestPositioning`、`fundingRateHistoryContracts`、
  `futuresCrowdingReadPath`、`futuresCrowdingFacts`、`cockpitDialScales`、`sentimentBucketPort`、
  `derivativesIdentity`）、`futures-crowding/`、`open-interest/`、`funding-rate/` 三域本体、
  `store/`（持仓、资金费率、多空比/足迹与驾驶舱的存储）、`cockpit/`（驾驶舱服务侧读数拼装与运行期）、
  `sources/`（G11-4 持仓/费率解析器与两支 funding fixtures）、`ui/`（驾驶舱组件、读数 hooks 与按需读客户端）、
  `settings/`（源项配置面）、`agents/`、`skills/positioning`。
- **不管**：驾驶舱卡面与抽屉组件、positioning 组件（`desktop/features/industry/cockpit/**`、
  `positioning/**`）与 7 个读数模型仍留产品，等下一批随 C5 卡面搬入；产品页面挂载与看板布局、
  文案表（`productText`）、角色名册与技能注册（`agentRoles`/`agentSkills`）、装配（`bootstrap`、
  `wiring`）与通知事件登记仍在产品；`public-query/{fundingRateHistoryQuery,openInterestHistoryQuery,
  fundingDomainContext}` 与 `signals/openInterest*` 也留产品。
- **站点依赖**：`binance` 站点目录、凭据、限额与健康归 `capabilities/data-sources`；
  `capabilities/data-sources` 不许反向 import 本包（G11）。

## 布局与入口

| 位置 | 放什么 |
|---|---|
| `index.ts` | 运行时入口（主进程/服务）：三域、存储、驾驶舱服务侧、契约与 manifest。不许 `.tsx`/CSS/react/antd，不转出 `./ui` |
| `ui/index.ts`（`@capabilities/derivatives/ui`） | 渲染层入口：驾驶舱纯模型、合约域契约与包内文案（渲染层只走这个入口，不取运行时入口——会拖进 node:sqlite） |
| `settings/` | 本包**全部设置界面**（S4 已建）：`DerivativesSourcesSettings` 管 positioning 源项配置（永续持仓名义额/资金费率/多空比/清算地图）＋行情卡 BTC/ETH/纳指三格，以及它的读写 client、纯模型与文案；只在渲染层用，公开组件经 `ui/index.ts` 转出 |
| `i18n/` | 两语码表（`zh-CN.ts` / `en-US.ts`）与 `useDerivativesText()`；manifest `texts.module` 指向 `./i18n/index.ts`，按码查表保留 |
| `contracts/` | 合约域契约、形状与跨文件纯数据（含 `publicQueryMethods` 的按需读方法 id） |
| `ui/read/` | 渲染层读数 hooks 与两个按需读客户端（客户端经平台 `invokeRegisteredMethod` 路由，不写产品 id） |
| `futures-crowding/`、`open-interest/`、`funding-rate/` | 三域本体：客户端、采集、刷新与读口 |
| `store/` | 本包自己的表与读口（`perpetualPositioningStore`、`fundingRateHistoryStore`、`futuresCrowdingStore`、`cockpitStore`） |
| `cockpit/` | 驾驶舱服务侧：读数拼装、远程读与运行期 |
| `sources/` | G11-4 的 `binanceFuturesPositioningParser` 与 `fixtures/`（两支 funding 夹具） |
| `agents/` | 包声明用的纯数据角色表（戌狗单 lead） |
| `skills/positioning/` | 戌狗技能 `positioning`（四步：四象限 → 大户持仓比 → 费率符号与松紧 → 下一拍看什么）与它的静态守卫 |
| `capability.manifest.ts` | 能力包声明（agents / sources / settings / cards / surfaces / texts） |

## 设置（S4）

- `settings/DerivativesSourcesSettings.tsx` 经 `ui/index.ts` 转出；manifest `settings` 只有一条
  `contract-sources`（`./settings/DerivativesSourcesSettings.tsx`），绑定三个源项
  `binance-futures-positioning`、`0xrouter-futures-long-short-ratio`、`0xrouter-futures-liquidation-map`
  （均在 `manifest.sources`）；两个 0xRouter 源项按需读、无采集 parser。
- 读写自持：`settings/derivativesSettingsClient.ts` 只写方法 id（`intelligence.readCellEnabled` /
  `setCellEnabled` / `setCellSelection`、`intelligenceSources.getSettingsView` / `listProfiles` /
  `saveProfile`），经平台 `invokeRegisteredMethod` + 生成路由表调用，不写产品 id、不 import 产品。
- 渲染复用 `@capabilities/data-sources/ui` 的通用行控件（`cellRow`）；格键、格 id、源名与写入 payload
  与原产品设置页逐值相同（`positioning:oi` / `:funding` / `:多空比` / `:清算地图`、`quotes:btc` /
  `:eth` / `:ndx`）。设置文案在包内 `i18n` 的 `settings.*`（与原产品表逐字一致）。
- 旧设置入口本轮不切换（S10 才切）；产品旧抽屉与 7 屏照常可用，可见面零变化。

## 端口（能力包不 import 产品）

形状与实现都在 `contracts/sentimentBucketPort.ts`；绑定集中在产品
`service/intelligence/application/dataSourcePortBindings.ts`（随 `dataSourcePortBindings` 调用）。

| 端口 | 语义 | 未绑时 | 到期 |
|---|---|---|---|
| `SentimentBucketPolicy`（`registerSentimentBucketPolicy` / `sentimentBucketPolicy`） | 恐惧贪婪五档边界（`sentiment` 那只刻度归情绪能力） | **必需端口**：抛 `sentiment-bucket-policy-unregistered` | **永久**（绑定来源：产品暂以 `fearGreedSnapshotPolicy` 同值注入；`sentiment` 建包后改由它提供，derivatives 不 import sentiment） |
| `openSourcesSettings`（导航注入，2026-12-19 裁定保留） | 产品在挂载处注入，打开产品现有数据源抽屉；能力包只调它，不认识 `menuId`/`productId` | 未绑时该入口不渲染（不是灰按钮） | **永久** |

## 临时件与到期断言

| 临时件 | 现在为什么存在 | 到期条件 | 到期后该消失的符号 |
|---|---|---|---|
| 产品 `contracts/{footprintDensity,longShortRatio,liquidationMapReference,cockpitRisk,openInterestHistory,openInterestPositioning,fundingRateHistoryContracts}.ts` 转发壳 | 旧引用路径零改过渡到包入口（渲染层取 `@capabilities/derivatives/ui`，主进程取 `@capabilities/derivatives`） | **C8 删旧** | 这些转发壳文件（引用全仓 0 命中后删） |
| 产品 `contracts/{cockpitDialScale,intelligenceQueryContracts}.ts` 里的 derivatives 转发片段 | 同上；这两只文件还承载情绪档与其它契约 | **C8 删旧**（其余内容归位后） | 指向 `@capabilities/derivatives` / `@capabilities/derivatives/ui` 的转发导出 |
| `capabilities/data-sources` 的 G11-4 残留 | 已清零（G11-4 已完成） | 已完成 | `parseBinanceFundingRatePayload` / `binanceFuturesPositioningParser` 在 data-sources 0 命中 |
| `DerivativesUiRuntime.text` 端口 | T1 已拆：组件直接 import 包内 `useDerivativesText()` | 已完成 | `DerivativesUiText` / 产品侧文案解析器装配在包内与 cockpit 装配点 0 命中 |
| `DerivativesReadRuntime` 读数注入端口 | T2 已拆：hooks 直接 import 包内客户端，产品侧 `derivativesReadRuntime.ts` 已删 | 已完成 | `DerivativesReadRuntime` / `readRuntime` 注入 prop 在包内与产品装配点 0 命中；客户端内 `market-intelligence` 0 命中 |
| `DerivativesUiRuntime.zodiac` 端口 | T3 已拆：`CockpitCard`/`PositioningPanel` 直接 import 平台 `IdentityBadge`，头像统一 `assets/avatars/zodiac-dog.jpg` | 已完成 | `DerivativesZodiacPair` / `DerivativesZodiacProps` / 产品 `CardZodiacMark` 适配层 0 命中；包内旧头像副本已删 |
| `DerivativesUiRuntime.sideDrawer` 端口 | T4 已拆：`CockpitDrawer` 直接 import 平台 `SideDrawer` | 已完成 | `DerivativesSideDrawerProps` / `MiSideDrawer` 适配层 0 命中 |
| `DerivativesUiRuntime.signalDetail` 端口 | T5 已拆：`positioningSignalDialog` 直接 import 平台 `SignalDetail` | 已完成 | `DerivativesSignalDetailProps` / `signalDetail` 注入在包内与产品装配点 0 命中 |
| `DerivativesUiRuntime` 整体与产品装配 | T7 已删：`runtime.tsx`、Provider/`useDerivativesUi`、产品 `cockpitUiRuntime.ts`/`cockpitTestUi.ts` 全部删除；`openSourcesSettings` 由产品在挂载处直接以 prop 注入 | 已完成 | `DerivativesUiRuntime` / `DerivativesUiProvider` / `useDerivativesUi` / `cockpitUiRuntime` / `cockpitTestUi` / `derivativesReadRuntime` 全仓生产代码 0 命中 |

到期断言由 `expiryRegister.test.ts` 棘轮住：G11-4 残留必须 0 命中；`fearGreedSnapshotPolicy`
在包内 0 命中；sentiment ↔ derivatives 双向 import 0 命中；产品转发壳仍在且指向包入口；本 README
的端口/到期登记在。

## 今天仍留在产品侧（与到期）

- **卡面与组件**：卡面、抽屉、表盘、清算热图、多空比/足迹/清算覆盖与 7 个读数模型已搬进包内
  `ui/`；产品侧只剩 `useCockpitQuote.ts` 这类读数接线、看板挂载与随包保留的回归用例。
- **角色名册与技能注册**：`contracts/agentRoles.ts` 的 `zodiac-dog` 行与 `contracts/agentSkills.ts`
  的 `positioning-skill-v1` 注册（module 已指包内；C3 前名册仍读产品表，双轨）；
  `contracts/workLogActors.ts`、`workLogWritePoints` 仍定义戌狗的工作记录行。
- **文案**：已随 T1 搬进包内 `i18n/`（`useDerivativesText()`）；产品侧还有读者从能力包入口取，产品 `productText.ts` 里 derivatives 段的删除由该表 owner 落（清单已报）。
- **装配与挂载**：`service/bootstrap.ts`、`intelligenceModuleRuntimes.ts`、`intelligenceModuleMarketData.ts`
  （共享 7 文件只由殿开发写）、`wiring`、看板挂载与格级启停。
- **读口与信号**：`public-query/{fundingRateHistoryQuery,openInterestHistoryQuery,fundingDomainContext}`、
  `signals/openInterest*`、`jobs/registerIntelligenceJobs.ts` 的 `binance-futures-positioning` 采集分支与
  `sourceCollectionStreamLine.ts` 的 `zodiac-dog` 归属行。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11。
- `capabilities/derivatives/entry.test.ts`：运行时入口不碰 `.tsx`/CSS/react/antd、不转出 `./ui`；
  `ui/index.ts` 传递依赖无 node-only；包内文件不绕回自己的 ui 入口。
- `capabilities/derivatives/expiryRegister.test.ts`：G11-4 残留清零、`fearGreedSnapshotPolicy` 0 命中、
  sentiment ↔ derivatives 双向 0 import、README 端口/到期登记。
- `products/market-intelligence/contracts/derivativesPackageManifest.test.ts`：manifest 与产品角色表/技能注册对账。
- 定向用例：`pnpm exec vitest run capabilities/derivatives`；两个 typecheck：
  `pnpm -s typecheck:products`、`pnpm --filter @macrobay/desktop-shell typecheck`。

维护者：殿开发。
