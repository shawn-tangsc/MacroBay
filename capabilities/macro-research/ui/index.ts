/**
 * macro-research 的渲染层公开入口（`@capabilities/macro-research/ui`）。
 *
 * 只做转出，不写组件、不做注册。设置面（`settings/`）经这里公开，设置中心按
 * manifest.settings 的 `component` 懒加载（文件名即导出名）。
 */
export { CoreIndicatorsSourcesSettings, type CoreIndicatorsSourcesSettingsProps } from '../settings/CoreIndicatorsSourcesSettings'
export { MacroSourceCellsSettings, type MacroSourceCellsSettingsProps } from '../settings/MacroSourceCellsSettings'
export * from './policy-path/PolicyPathTextContext'
export * from './policy-path/PolicyPathCard'
export * from './policy-path/PolicyPathDrawer'
export * from './policy-path/PolicyPathSurface'
export * from './read/policyPathReadingClient'
export * from './read/coreIndicatorSourcePrefsClient'
export * from './read/intelligenceMacroSeriesReadingsClient'
export * from './read/macroRatesSnapshotClient'
export * from './read/manualMacroClient'
export * from './policy-path/policyPathMonth'
export * from './policy-path/policyPathSettlementText'
export * from './policy-path/usePolicyPathReading'
export * from './macro-indicator/types'
export * from './macro-indicator/IndicatorCards'
/* indicatorCardCopy 与 macroIndicatorCardCopy 各有一份 CardWhy；公开入口只转出 macroIndicatorCardCopy 的那份（MacroIndicatorDrawer 用它），indicatorCardCopy 其余具名转出。 */
export { stateLine, chipText, publishedTag, updatedTag, countdownTag, formatValue, stamp, sourceLine, sourceLabelOf } from './macro-indicator/indicatorCardCopy'
export * from './macro-indicator/indicatorCellNotes'
export * from './macro-indicator/releaseCountdown'
export * from './macro-indicator/macroIndicatorCardCopy'
export * from './macro-indicator/macroIndicatorDrawerMeasure'
export * from './macro-indicator/macroIndicatorMinicalText'
export * from './macro-indicator/macroDrawerActionsCopy'
export * from './macro-indicator/MacroDrawerActions'
export * from './macro-indicator/useMacroIndicatorFacts'
export * from './dashboard/DashboardMacroRow'
export { useDrawerPlotMeasure } from './macro-indicator/useDrawerPlotMeasure'

export * from './macro-indicator/macroIndicatorDrawerText'
export * from './macro-indicator/MacroIndicatorDrawer'

export * from './macro-indicator/MacroIndicatorDrawerSlots'

export * from './ust-curve/UstCurveChart'
export * from './ust-curve/UstYieldCurveCard'
export * from './ust-curve/UstYieldCurveSection'
export * from './ust-curve/ustCurveModel'
export * from './ust-curve/ustRowLinks'

export * from './expectation/ExpectationChart'
export * from './expectation/ExpectationMarketLink'
export * from './expectation/ExpectationPanel'
export * from './expectation/expectationChartCopy'
export * from './expectation/expectationChartGeometry'
export * from './expectation/readoutPlacement'
export * from './expectation/useExpectationSeries'

export * from './mapping-rules/MappingRulesDialog'
export * from './mapping-rules/MappingRulesPanel'
export * from './mapping-rules/mappingRulesCells'
export * from './mapping-rules/mappingRulesCopy'
export * from './mapping-rules/mappingRulesExport'
export * from './mapping-rules/mappingRulesFilters'
export * from './agentAvatar'
export * from './macro-read/macroReadSections'
export * from './macro-read/MacroReadDetailContent'
