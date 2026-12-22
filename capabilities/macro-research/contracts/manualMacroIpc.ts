/**
 * 手动宏观解读（叫辰龙解读 / 推送结论）的 IPC 方法 id（宏研机制与产品服务之间的稳定契约）。
 * 产品 id 由生成的 method→product 路由表给出，包内不写产品 id。
 */
export const MANUAL_MACRO_IPC_METHODS = Object.freeze({
  getManualMacroState: 'marketAnalysis.getManualMacroState',
  startManualMacroRead: 'marketAnalysis.startManualMacroRead',
  pushManualMacroConclusion: 'marketAnalysis.pushManualMacroConclusion'
} as const)
