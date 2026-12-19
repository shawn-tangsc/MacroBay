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
export * from './policy-path/policyPathMonth'
export * from './policy-path/policyPathSettlementText'
export * from './policy-path/usePolicyPathReading'
