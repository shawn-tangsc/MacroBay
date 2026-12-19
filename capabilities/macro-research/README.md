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
  `signals/ustRatesSignal`；渲染层 `ui/`（利率路径卡/抽屉、宏观指标卡/抽屉与 CSS、S7 设置组件）与
  两语 `i18n/`；辰龙 lead 声明与 `skills/macro-event-analysis`。
- **不管**：站点目录、凭据、限额与源级健康底座（`capabilities/data-sources`，且底座不许反向 import 本包）；
  日历 feed/日历读服务与 `PolicyPathLinkPort`（已删，event-watch 不再依赖本包）；同表存储 `macroMarketStore`
  归 `capabilities/market-watch`；`macroImpactRules`/`evaluateMacroRules` 归 `capabilities/intelligence`（§3.4.3 v45 裁定：判读规则不随域包）；
  产品页面挂载、看板布局、产品文案表、IPC 接线与角色名册（C3/C9/S9/S10 前仍在产品）；其它能力包的域。

## 入口与现状

- 运行时入口：`index.ts`（主进程/服务；本包直出，无过渡转发）；
  渲染层入口：`ui/index.ts`（转出 S7 设置组件、利率路径卡/抽屉、宏观指标卡/抽屉及注入面）；纯值入口：
  `browser.ts`（渲染层与主进程共用的纯契约/目录/信号）。
- 产品侧旧路径（`contracts/policyPath`、`contracts/metricKeyConcept`、`contracts/coreIndicatorSourcePrefs`、
  `contracts/macro/macroRatesSnapshotContracts`、`service/intelligence/{macro-market,macro-rates,policy-path,analysis,signals}` 等）
  仍留转发壳，消费者一行不改；C9 收口删除。
- manifest：`sources` 五条（policy-path-market、fred-rates-liquidity、bea-economic-series、bls-economic-series、
  treasury-fiscal-data；前四条带 parser 指针）；`settings` 两条（`core-indicators` 无 sources、
  `policy-treasury-sources` 绑 policy-path-market/fred-rates-liquidity）；`texts` 指 `./i18n/index.ts`；
  `agents` 辰龙 lead（`skills: ['macro-event-analysis', 'plain-speech']`）；`dependsOn`
  `['event-watch', 'intelligence', 'market-watch']`（G7 无环）；`cards` 两张（宏观指标卡、利率路径卡）与
  `surfaces` 两个抽屉面（`macro-indicator-drawer` 主入口、`policy-path-drawer`）随包声明（C5/C7 挂载接线仍留产品）。
- 尚未搬/未收口（均留产品，非本包缺口）：`analysisSessionProfiles.ustRates`、
  `macroReleaseTriggerFacts`（挂产品分析框架）；agent 读口/tools 与 IPC handler 注册留产品接线；
  产品 `productText` 旧键待 S9 删、旧转发壳待 C9 删、旧设置抽屉入口待全局 S10（settings-hub）切换；
  可见面（宏观指标卡/抽屉、利率路径卡/抽屉）待界面设计复签。

维护者：殿开发。
