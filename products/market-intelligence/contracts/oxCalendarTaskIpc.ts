/**
 * 丑牛四个任务的**手动测试入口**（用户 2026-12-15 06:1x：「十二生肖殿上面的立即分析，你加上丑牛的四个任务的测试按钮」）。
 *
 * 四个任务就是读者能看懂的四种活，不是四个作业名：
 * - `broadcast` 播报：发布前四档提醒/播报那一拍；
 * - `preReleaseBackfill` 事前补值：发布前把共识、公布时刻、官网地址补上（网上取证那一拍）；
 * - `postReleaseValues` 事后获取发布值或者结论：发布后把实际值/前值取回来（值回补扫描 + 网上取数那一拍）；
 * - `interpretation` 解读：发布到点后出一篇解读（DSH 丑牛那条路）。
 *
 * 三条边界：
 * 1. **不是分析运行**：不进 `ANALYSIS_RUN_TARGET_KEYS`、不带模块、不写 `mi_analysis_runs`——
 *    这四件事都不产出「六块判断」，混进去会让分析台账里多出四种怪运行；
 * 2. **跑的是同一实现**：这里只转发到各任务现成的那一拍，不另写一套「手动版」；
 * 3. 已经有的窗口/次数/30 天上限一个不松：按钮＝「现在就查一次」，不是「绕过限制」。
 */
export const OX_CALENDAR_TASK_KEYS = Object.freeze([
  'broadcast',
  'preReleaseBackfill',
  'postReleaseValues',
  'interpretation'
] as const)

export type OxCalendarTaskKey = (typeof OX_CALENDAR_TASK_KEYS)[number]

export const OX_CALENDAR_TASK_IPC_METHODS = Object.freeze({
  runNow: 'runOxCalendarTaskNow'
} as const)

/**
 * 一次手动跑的结果。**可判定**（用户 2026-12-15：结果要有回执，不许点了没反应）：
 * - `completed` 带 `dispatched`：这一拍实际派出去几条；`0` 是「没有可派」而不是失败；
 * - `skipped` 带具名原因（同一条任务已经有一条在跑，连点不重复派发）；
 * - `failed` 带具名码（任务自己抛的码，原样透出，不糊成「失败」两个字）。
 */
export type OxCalendarTaskRunResult =
  | Readonly<{ state: 'completed'; task: OxCalendarTaskKey; dispatched: number }>
  | Readonly<{ state: 'skipped'; task: OxCalendarTaskKey; reasonCode: 'already-running' }>
  | Readonly<{ state: 'failed'; task: OxCalendarTaskKey; failureCode: string }>

export function isOxCalendarTaskKey(value: unknown): value is OxCalendarTaskKey {
  return typeof value === 'string' && (OX_CALENDAR_TASK_KEYS as readonly string[]).includes(value)
}

/** 任务名的 i18n 前缀：四个名字与按钮上的那颗丑牛徽记在渲染层拼。 */
export const OX_CALENDAR_TASK_LABEL_KEY_PREFIX = 'pages.intelligence.portal.analysisTimeline.oxTask.'
