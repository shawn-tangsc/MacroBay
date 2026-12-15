/**
 * 殿的 IPC 方法名（**只读三件**）：注册器、产品清单基线与渲染层客户端都从这里取，
 * 三处各写一遍方法名就会漂——漂了的表现是「清单封条红」或「客户端调一个不存在的口」。
 *
 * 写口不在这里，也不在 IPC：`appendWorkLog` 只在主进程里被写点调用。
 */
export const WORK_LOG_IPC_METHODS = Object.freeze({
  list: 'workLog.list',
  detail: 'workLog.detail',
  activity: 'workLog.activity',
  statusSummary: 'workLog.statusSummary',
  /** 值班条：只读 channel_dispatch_runs 的三个数（与殿列表无关，不占行、不加 actor_key）。 */
  channelDispatchDuty: 'intelligence.channelDispatchDuty',
  /** 巡检（只读）：按角色算「缺对象/摘要/证据」的条数。 */
  completeness: 'workLog.completeness',
  /**
   * 发帖记录（只读，2026-12-12）：殿行指回的那一单在帖子库里的正文、这一版留痕与投递尝试。
   * 与上面几件同形：只读、只回事实；帖子的写口不进 IPC。
   */
  postRunSource: 'workLog.postRunSource'
})
