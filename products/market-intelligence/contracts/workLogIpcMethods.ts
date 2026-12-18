/**
 * 殿的产品只读口（B2b-2）：殿的五个读口（list/detail/activity/statusSummary/completeness）已改走
 * **平台通道** `window.platform.agentHall.*`（B1 落地，产品 IPC 不再注册这五个旧方法名）。
 *
 * 产品只留一件业务只读口：发帖记录（帖子库是产品的账，详情业务页自己调）。
 * 值班条已由平台投影 `agentHall.projection.duty` 给（`registerAgentHallDutyPort`），
 * 过渡期的 `intelligence.channelDispatchDuty` 已摘除。
 *
 * 写口不在这里，也不在 IPC：`appendWorkLog` 只在主进程里被写点调用。
 */
/** 产品 id（渲染层登记通道时用；与 `registerWorkLogIpc` 同一份，不各写一个）。 */
export const WORK_LOG_PRODUCT_ID = 'market-intelligence'

export const WORK_LOG_IPC_METHODS = Object.freeze({
  /**
   * 发帖记录（只读，2026-12-12）：殿行指回的那一单在帖子库里的正文、这一版留痕与投递尝试。
   * 只读、只回事实；帖子的写口不进 IPC。
   */
  postRunSource: 'intelligence.postRunSource'
})
