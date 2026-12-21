/**
 * derivatives 能力包的**浏览器安全纯值入口**：渲染层可达的产品契约只从这里取
 * 纯数据/纯函数/类型，不碰运行时入口 `index.ts`（它带着 node-only 的 store 与采集器）。
 *
 * 这里只转出纯契约模块；G15 守卫会检查传递依赖里不出现 `node:*`、react/antd，
 * 也不许 import 自己的 `index.ts`。
 */
export * from './contracts/openInterestHistory'
export * from './contracts/publicQueryMethods'
export * from './contracts/openInterestPositioning'
export * from './contracts/fundingSignFlip'
export * from './contracts/positioningStorageStandard'
export * from './analysis/positioningProfile'
export * from './analysis/openInterestSignals'
export * from './analysis/fundingSignFlipSignals'
export * from './analysis/analysisVocabulary'
export * from './i18n/openInterestNotificationSentences'
export * from './i18n/fundingSignFlipNotificationSentences'
export * from './signals/openInterestSignalQuery'
export * from './signals/fundingSignFlipSignalQuery'
