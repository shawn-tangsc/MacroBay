/**
 * 运行详情（`marketAnalysis.getAnalysisRun` 的返回）**在 IPC 上可能出现的键集**——只有这一份。
 *
 * 为什么必须只有一份：这一路有两个精确键集校验器（详情抽屉 `marketAnalysisTimelineSanitizers.sanitizeRun`、
 * 自动会话卡片 `marketAnalysisRunOutcome.sanitizeRunOutcome`），各自抄一份键表的下场已经出现过三次：
 * 主进程加了一个键、某一份没跟上，那条运行就被判成「读不到」，界面画成读取失败（2026-11-28、
 * 2026-11-30 各一次）。两个校验器都读这里，谁也不再抄第二份。
 *
 * `required` 是每一版主进程都会带的键；`optional` 是可能出现、但旧主进程可能不带（或缺席有语义）的键。
 * 守卫 `analysisTimelineService.viewKeys.test.ts` 用**真投影**比对两边集合相等：投影多出一个键、
 * 或这里漏登记一个键，都先红。
 */
export const marketAnalysisRunViewFields = Object.freeze({
  required: Object.freeze([
    'id', 'eventGroupId', 'analysisPhase', 'status', 'failureCode',
    'queuedAt', 'startedAt', 'completedAt', 'asOf', 'dataCutoff', 'evidenceCount'
  ]),
  optional: Object.freeze([
    /** 变更摘要；老主进程可能不带，`null` 表示这次推不出来。 */
    'change',
    /** 触发键（读者要知道这次是怎么触发的）。 */
    'triggerKey',
    /** 徽记来源（三态：缺席／null／有值）。 */
    'moduleId',
    /** 触发依据（账本证据里的规则 id 与读数）。 */
    'triggerEvidence',
    /** 本次实际用到的数据源。 */
    'dataSources',
    /** 复盘/修正那一屏的首份完成时刻。 */
    'initialRunCompletedAt',
    /** 失败到规则/段落那一层的具名原因。 */
    'failureDetailCode'
  ])
} as const)

export type MarketAnalysisRunViewField =
  | (typeof marketAnalysisRunViewFields.required)[number]
  | (typeof marketAnalysisRunViewFields.optional)[number]
