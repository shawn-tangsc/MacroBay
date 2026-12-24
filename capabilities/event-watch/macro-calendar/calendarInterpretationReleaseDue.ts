import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import { calendarInterpretationReleaseWindowMs } from './interpretation/calendarEventInterpretationBackfillJob'

/**
 * **这一拍要不要把「看一眼解读」交出去**（2026-12-15 真机 PPI 之后从作业里抽出来）。
 *
 * 判据三条，全在这里：
 * - **值已经落库**（`actualLanded === true`）才看：值没到，喊了也是 `candidates:0`——今天 PPI
 *   13:30 发布、14:00:30 才落值，到点那一拍喊完就再没人看，四个 high 场次全漏；
 * - **窗是发布后那 45 分钟**（常量只有解读侧一处）：不放宽、不扫历史，窗外的「已经过了就过了」；
 * - 发布时刻解析不出来就不进：不拿「读不到」当「刚发布」。
 *
 * 它不是定时扫描：调用点是播报那一拍（日历链），不挂通用值写入口；窗内重复调也是安全的——
 * 已经出稿的只计数、不再花调用，当天失败过的自动路径不再试（判据在解读侧）。
 */
export function dueInterpretationEventKeys(
  events: readonly CalendarBroadcastEvent[],
  nowIso: string
): readonly string[] {
  const nowMs = Date.parse(nowIso)
  if (!Number.isFinite(nowMs)) return []
  const keys: string[] = []
  const seen = new Set<string>()
  for (const event of events) {
    if (event.actualLanded !== true) continue
    const at = event.scheduledAt === undefined ? Number.NaN : Date.parse(event.scheduledAt)
    if (!Number.isFinite(at)) continue
    const age = nowMs - at
    if (age < 0 || age > calendarInterpretationReleaseWindowMs) continue
    const key = event.interpretationEventKey ?? event.eventKey
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }
  return keys
}

export function releaseInterpretationDue(
  events: readonly CalendarBroadcastEvent[],
  nowIso: string
): boolean {
  return dueInterpretationEventKeys(events, nowIso).length > 0
}
