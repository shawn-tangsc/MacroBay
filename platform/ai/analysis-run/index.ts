/**
 * 通用分析运行机制的平台入口（A0 骨架）。
 *
 * 运行器只认这里的通用契约与能力注册的钩子；不 import 任何能力/产品。
 */
export * from './contracts/analysisKinds'
export * from './contracts/analysisRun'
export * from './contracts/analysisEvidence'
export * from './contracts/analysisOutput'
export * from './contracts/analysisOutputShape'
export * from './contracts/analysisFailure'
export * from './contracts/analysisSummary'
export * from './contracts/hooks'
