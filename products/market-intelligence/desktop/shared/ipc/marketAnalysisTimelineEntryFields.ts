/**
 * 时间轴行（`listTimeline` / `getTimelineEntry` 的每一条）**在 IPC 上可能出现的键集**——只有这一份。
 *
 * 为什么必须只有一份：行的投影在服务侧（`analysisTimelineService.toTimelineEntry`），行的精确键集
 * 校验在渲染侧（`marketAnalysisTimelineSanitizers.sanitizeEntry`）。两处各写一份，服务端加一个键而
 * 校验器没跟上，`sanitizePage` 会把**整页**判成不可读——列表画成「读取失败」，比单张卡更严重
 * （2026-11-28、2026-11-30 已经各发生过一次同形状的事故）。两个方向都由
 * `analysisTimelineService.rowKeys.test.ts` 用**真投影**比对集合相等钉住。
 *
 * `required` 是当前版本每一行都会有的键；`optional` 是可能出现、但旧主进程可能不带的键。
 */
export const marketAnalysisTimelineEntryFields = Object.freeze({
  required: Object.freeze([
    'id', 'eventGroupId', 'analysisRunId', 'kind', 'status', 'occurredAt',
    'summaryRef', 'safeTitle', 'safeExcerpt', 'version'
  ]),
  optional: Object.freeze([
    /** 这一行自己那次判定；老主进程不带。 */
    'triggerStatus',
    /** 结构化方向 key；老载荷可能不带。 */
    'direction',
    /** 这条结论属于哪类事件（`macro` / `sentiment` / …）。 */
    'groupType',
    /** 事件主体（新闻标题、指标名）——同一屏里两条相隔几秒的结论靠它区分。 */
    'groupSubject',
    /** 同一次运行稳定的键（`running` → 发布 之间不换行身份）。 */
    'runKey',
    /** 失败行的运行失败码；未知码由界面兜一句「解析失败」。 */
    'failureCode',
    /**
     * 失败明细码（`dialogue-<哪一问>:<什么原因>[:<命中的值>]`）：行上的那句话靠它说清
     * 「哪一问、哪个数」，不再只印一句「和证据对不上」（用户 2026-12-08 07:3x）。
     */
    'failureDetailCode',
    /** 徽记来源三态：缺席／null／有值。 */
    'moduleId',
    /** 这次运行自己的触发键（仅在没有模块归属时用来判盘口/重跑）。 */
    'triggerKey',
    /** 谁写的：三态（缺席＝旧主进程／null＝产品侧作者／角色键）。 */
    'authorRoleKey',
    /**
     * 四段正文与置信度（用户 2026-12-07 16:0x 的回归）：服务端投影已经带上它们，
     * 但这张键集没跟上——`sanitizePage` 的精确键校验把整页判成不可读，界面只剩「读取失败」。
     * **服务端加一个键，这里必须同笔加**，否则一处漏登记 = 整页读不出来。
     */
    'narrativeSections',
    'narrativeConfidence',
    /** 触发依据（与详情同源）：服务端新列，旧主进程不带。 */
    'triggerBasis'
  ])
} as const)

export type MarketAnalysisTimelineEntryField =
  | (typeof marketAnalysisTimelineEntryFields.required)[number]
  | (typeof marketAnalysisTimelineEntryFields.optional)[number]
