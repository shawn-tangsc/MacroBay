/**
 * 殿的产品只读口（B2）：殿的五个读口（list/detail/activity/statusSummary/completeness）已改走
 * **平台通道** `window.platform.agentHall.*`（B1 落地，产品 IPC 不再注册这五个旧方法名）。
 *
 * 产品只留两件业务只读口：
 *  - 值班条：平台表 `channel_dispatch_runs` 由平台读（B1 投影已带 duty），这个口过渡期给页面用；
 *  - 发帖记录：帖子库是产品的账，详情业务页自己调（`intelligence.postRunSource`）。
 *
 * 写口不在这里，也不在 IPC：`appendWorkLog` 只在主进程里被写点调用。
 */
export const WORK_LOG_IPC_METHODS = Object.freeze({
  /** 值班条：只读 channel_dispatch_runs 的三个数（与殿列表无关，不占行、不加 actor_key）。 */
  channelDispatchDuty: 'intelligence.channelDispatchDuty',
  /**
   * 发帖记录（只读，2026-12-12）：殿行指回的那一单在帖子库里的正文、这一版留痕与投递尝试。
   * 只读、只回事实；帖子的写口不进 IPC。
   */
  postRunSource: 'intelligence.postRunSource'
})
