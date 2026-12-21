/**
 * 日报 IPC 方法名（纯数据，能力包与 manifest 共用一份）。
 *
 * 这些方法在能力包里注册（`ipc/registerDailyBriefingIpc.ts`），产品 id 由装配注入；
 * 方法名本身沿用迁移期产品命名空间，值逐字不变。分到契约文件是为了让 manifest
 * 的 `ipc` 声明只 import 纯数据，不把注册实现（带平台运行时依赖）拖进构建期扫描。
 */
export const DAILY_BRIEFING_IPC_METHODS = Object.freeze({
  getToday: 'intelligence.dailyBriefing.getToday',
  list: 'intelligence.dailyBriefing.list',
  get: 'intelligence.dailyBriefing.get',
  listAttempts: 'intelligence.dailyBriefing.listAttempts',
  regenerate: 'intelligence.dailyBriefing.regenerate',
  publishToPhone: 'intelligence.dailyBriefing.publishToPhone',
  getProgress: 'intelligence.dailyBriefing.getProgress',
  getSettings: 'intelligence.dailyBriefing.getSettings',
  saveSettings: 'intelligence.dailyBriefing.saveSettings',
  getStorageState: 'intelligence.dailyBriefing.getStorageState',
  retryUpgrade: 'intelligence.dailyBriefing.retryUpgrade',
  deletePeriod: 'intelligence.dailyBriefing.deletePeriod',
  listPeriods: 'intelligence.dailyBriefing.listPeriods',
  createPeriod: 'intelligence.dailyBriefing.createPeriod',
  updatePeriod: 'intelligence.dailyBriefing.updatePeriod',
  removePeriod: 'intelligence.dailyBriefing.removePeriod'
})

export type DailyBriefingIpcMethods = typeof DAILY_BRIEFING_IPC_METHODS
export type DailyBriefingIpcMethodKey = keyof DailyBriefingIpcMethods
