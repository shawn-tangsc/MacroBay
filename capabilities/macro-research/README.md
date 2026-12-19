# macro-research（辰龙 · 宏观研究所）

宏观研究能力包：宏观序列的解析与口径、宏观指标适配配置、取数目标解析、源健康、宏观发布触发判定、
利率/政策路径读数与设置面，以及辰龙（`zodiac-dragon`）的角色声明与技能。

## 管什么 / 不管什么

- **管**：G11-3 的四个宏观 parser（FRED/BEA/BLS/财政部）与 `macroMetricAdapterConfig`、
  `resolveMacroMetricFetchTargets`、`macroSourceHealth`；宏观序列三族登记表（rates / daily / treasury）与
  `macro-rates/*` 读层、`treasuryTgaHistory`、`macroMarketMetricWindowSink`；`policy-path/` 全部（三个 store、
  盘口/SEP 解析、query service、runtime）与 `polymarketConsensusPolicy`；指标目录 `contracts/metricCatalog`、
  `metricKeyConcept`、`policyPath` 等契约；核心指标 prefs 存储/键与设置面（S7）；`analysis/` 的
  `ustRatesTriggerPolicy`、`triggerSkipReasons`、`macroEvidenceRef`、`providerReleaseSurprisePolicy`；
  `signals/ustRatesSignal`；辰龙 lead 声明与 `skills/macro-event-analysis`。
- **不管**：站点目录、凭据、限额与源级健康底座（`capabilities/data-sources`，且底座不许反向 import 本包）；
  日历 feed/日历读服务与 `PolicyPathLinkPort`（已删，event-watch 不再依赖本包）；同表存储 `macroMarketStore`
  归 `capabilities/market-watch`；`macroImpactRules` 归 `capabilities/intelligence`（引擎边界待架构师裁决）；
  产品页面挂载、看板布局、产品文案表、IPC 接线与角色名册（C3 前仍在产品）；其它能力包的域。

## 入口与现状

- 运行时入口：`index.ts`（主进程/服务；本包直出，无过渡转发，除 `evaluateMacroRules` 仍从 intelligence 转出）；
  渲染层入口：`ui/index.ts`（转出 S7 设置组件）；纯值入口：`browser.ts`（渲染层与主进程共用的纯契约/目录/信号）。
- 产品侧旧路径（`contracts/policyPath`、`contracts/metricKeyConcept`、`contracts/coreIndicatorSourcePrefs`、
  `contracts/macro/macroRatesSnapshotContracts`、`service/intelligence/{macro-market,macro-rates,policy-path,analysis,signals}` 等）
  仍留转发壳，消费者一行不改；C9 收口删除。
- manifest：`sources` 五条（policy-path-market、fred-rates-liquidity、bea-economic-series、bls-economic-series、
  treasury-fiscal-data；前四条带 parser 指针）；`settings` 两条（`core-indicators` 无 sources、
  `policy-treasury-sources` 绑 policy-path-market/fred-rates-liquidity）；`texts` 指 `./i18n/index.ts`；
  `agents` 辰龙 lead（`skills: ['macro-event-analysis', 'plain-speech']`）；`dependsOn`
  `['event-watch', 'intelligence', 'market-watch']`（G7 无环）。
- 尚未搬/未收口：`macroImpactRules`（intelligence 内，待架构师裁决）；`analysisSessionProfiles.ustRates`、
  `macroReleaseTriggerFacts`（留产品，挂产品分析框架）；agent 读口/tools 与 IPC handler 注册留产品接线；
  cards/抽屉（⑥ 剩余，待界面设计复签后搬）；旧设置入口/旧抽屉待 S10 切换。

维护者：殿开发。
