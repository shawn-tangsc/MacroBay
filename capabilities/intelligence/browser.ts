/**
 * intelligence 的浏览器安全纯值入口（渲染层与主进程共用）。
 *
 * 只 re-export 纯契约 / 纯函数 / 纯数据；不引根 `index.ts`（带 node 存储）、不引 `/ui`
 * （带 React/CSS），也不引任何 node-only 模块。渲染层与产品只从这里取本包的纯值。
 */
export * from './contracts/newsInterpretationTemplateText'
export * from './analysis/analysisVocabulary'
export * from './contracts/newsInterpretationRequestContracts'
export * from './contracts/newsAnalysisRead'
export * from './contracts/intelligenceEvents'
export * from './contracts/monkeyHandoff'
export * from './contracts/intelligenceQueryContracts'
export * from './contracts/intelligenceIpcMethods'
export * from './contracts/hotTopicProof'
export * from './contracts/xBloggerWhitelist'
export { ensureIntelligenceDeputyActorDeclarations } from './contracts/workLogActorDeclaration'
export * from './i18n'
