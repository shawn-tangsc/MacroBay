/**
 * macro-research 的**浏览器安全纯值入口**：渲染层与主进程都可用的纯契约（不含 `node:*`、不含 store/采集器）。
 *
 * 产品侧旧契约路径（`contracts/policyPath.ts`、`contracts/policyPathPhase.ts`、
 * `contracts/metricKeyConcept.ts`、`contracts/coreIndicatorSourcePrefs.ts`、
 * `service/intelligence/polymarketEventUrl.ts`）现在是转发壳，只指向这里；
 * 运行时入口 `index.ts` 只给主进程/服务。
 */
export * from './contracts/policyPath'
export * from './contracts/policyPathPhase'
export * from './contracts/policyPathIpc'
export * from './contracts/metricKeyConcept'
export * from './contracts/coreIndicatorSourcePrefs'
export * from './policy-path/polymarketEventUrl'
export * from './macro-market/macroMarketSeries'
export * from './analysis/macroEvidenceRef'
export * from './analysis/triggerSkipReasons'
export * from './analysis/ustRatesTriggerPolicy'
export * from './application/coreIndicatorSourcePreferenceKey'
export * from './policy-path/polymarketConsensusPolicy'
export * from './contracts/metricCatalog'
export * from './contracts/macroRatesSnapshotContracts'
export * from './contracts/macroSeriesReadingsContracts'
export * from './contracts/macroResearchIdentity'
export * from './signals/ustRatesSignal'
export * from './analysis/providerReleaseSurprisePolicy'
export { policyPathText } from './i18n/policyPathText'

export * from './contracts/macroRatesFactMetrics'
export * from './contracts/analysisTrigger'
export * from './contracts/analysisPolicyPathMetrics'
export * from './contracts/dragonWork'
export * from './contracts/coreIndicatorSourcePrefsIpc'
export * from './contracts/manualMacroIpc'
/** 纯数据模型（无 React/antd）：主进程与渲染层的国债收益率行/曲线计算共用同一份。 */
export * from './ui/ust-curve/ustCurveModel'
export * from './ui/ust-curve/ustRowLinks'
export * from './analysis/analysisVocabulary'
export * from './application/macroSourceCatalogMetadata'
