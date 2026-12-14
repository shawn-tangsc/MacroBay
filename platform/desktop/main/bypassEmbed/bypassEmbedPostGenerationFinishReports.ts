/**
 * 「本单结束」上报处（用户 2026-12-14）：结束由**群里的人**判、由它上报，不再由业务盯着发布回执判。
 *
 * 真机那单稿早定稿了，业务还在等「发布成功」这个回执 → 一直 running → 殿上永远「进行中」。
 * 现在巳蛇调 `report_finished`，运行时收到就 finish：停轮询、写终态、按内容推一条。
 * 业务侧的「稿齐自动收口」仍保留，作为没上报时的兜底（来源记 `auto`）。
 */
export type ReportedFinishStatus = 'succeeded' | 'failed' | 'refused'

export type ReportedFinish = Readonly<{
  status: ReportedFinishStatus
  detail: string
  push?: Readonly<{ title: string; body: string }>
  at: number
}>

const reports = new Map<string, ReportedFinish>()

/** 第一次上报为准（重复上报不改写结论，只记一条）。 */
export function reportGroupTaskFinished(workKey: string, report: Omit<ReportedFinish, 'at'> & { at?: number }): boolean {
  if (reports.has(workKey)) return false
  reports.set(workKey, Object.freeze({ ...report, at: report.at ?? Date.now() }))
  return true
}

/** 业务每轮读一次：有上报就按它收口。 */
export function reportedFinishOf(workKey: string): ReportedFinish | undefined {
  return reports.get(workKey)
}

/** 用例用：清空。 */
export function forgetReportedFinishesForTest(): void {
  reports.clear()
}
