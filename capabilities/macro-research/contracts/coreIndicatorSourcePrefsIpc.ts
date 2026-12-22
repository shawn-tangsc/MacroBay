/**
 * 核心指标「指标 × 源」偏好读写的 IPC 方法 id（宏研读 client 与产品服务之间的稳定契约）。
 * 产品 id 由生成的 method→product 路由表给出，包内不写产品 id。
 */
export const CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS = Object.freeze({
  read: 'intelligence.coreIndicatorSources.read',
  set: 'intelligence.coreIndicatorSources.set'
} as const)
