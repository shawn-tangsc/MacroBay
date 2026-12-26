import { ROOSTER_ANALYSIS_IPC_METHODS } from './roosterAnalysis'

/** 酉鸡完整分析 / 往期定调 / 手动重新判断的产品 IPC 路由（产品 manifest 合并进 serviceRoutes）。 */
export const roosterAnalysisServiceRoutes = Object.values(ROOSTER_ANALYSIS_IPC_METHODS).map((method) => ({ method }))
