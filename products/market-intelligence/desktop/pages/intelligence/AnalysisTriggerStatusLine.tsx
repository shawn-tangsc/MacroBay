import type { MarketAnalysisTriggerStatus } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 时间轴每一行底下那半句「最近一次判定：…」。
 *
 * 抽出来是因为那份文件顶到了体积门禁，而这一段自身的语义完整：**一行只说一件事**。
 *
 * 两档写法（用户 2026-12-02 截图：「盘口定时的时间怎么那么怪？」——一行里叠了
 * 「（24:00）（开盘 00:00）（00:05:50 起）」，看起来像在说三件事）：
 * - **盘口**：开盘时刻只由那句话给（「美洲盘开盘（00:00）」），这里只说**晚没晚**；
 *   不再追加「（开盘 HH:mm）」，也不再追加「（HH:mm:ss 起）」——行首那个时间就是结论时刻。
 * - **非盘口**（市场急动、规则触发…）：`（HH:mm:ss 起）` 照旧，那里的时间对读者有意义。
 */
export type AnalysisTriggerStatusText = Readonly<{
  label: string
  since: string
  slotOnTime: string
  slotLateBy: string
  slotLateByMinutes: string
  reasons: Record<string, string>
}>

/**
 * 盘口开跑晚了多久。**只用已有两列算**（`slotOpenAt` 与 `decidedAt`），缺一边就不写——
 * 默认 0 会把「不知道」说成「准时」。不到 1 分钟按准时算：秒级抖动不该写成「晚 0 分 40 秒」。
 */
export function slotDelayNoteOf(
  status: Readonly<{ slotOpenAt?: string; decidedAt: string }>,
  text: Pick<AnalysisTriggerStatusText, 'slotOnTime' | 'slotLateBy' | 'slotLateByMinutes'>
): string | undefined {
  if (status.slotOpenAt === undefined) return undefined
  const open = Date.parse(status.slotOpenAt)
  const decided = Date.parse(status.decidedAt)
  if (!Number.isFinite(open) || !Number.isFinite(decided)) return undefined
  const lateMs = decided - open
  if (lateMs < 60_000) return text.slotOnTime
  const minutes = Math.floor(lateMs / 60_000)
  const seconds = Math.round((lateMs % 60_000) / 1000)
  return seconds === 0
    ? text.slotLateByMinutes.replace('{minutes}', String(minutes))
    : text.slotLateBy.replace('{minutes}', String(minutes)).replace('{seconds}', String(seconds))
}

export function AnalysisTriggerStatusLine(input: Readonly<{
  status: MarketAnalysisTriggerStatus
  text: AnalysisTriggerStatusText
  /** 读者点的那一下是**一次性时刻**，读作时间而不是「起」。 */
  oneOff: boolean
  formatDecidedAt: (instant: string) => string
}>): React.ReactElement {
  const { status, text } = input
  const delay = slotDelayNoteOf(status, text)
  const decidedSuffix = input.oneOff ? '' : ` ${text.since}`
  return <small className="mi-analysis-timeline__trigger-status" data-trigger-status={status.reasonCode}>
    {text.label}：{text.reasons[status.reasonCode]}
    {delay === undefined ? null : ` · ${delay}`}
    {status.slotOpenAt === undefined ? `（${input.formatDecidedAt(status.decidedAt)}${decidedSuffix}）` : null}
  </small>
}
