/**
 * Owner: products/market-intelligence/service/intelligence/analysis。
 *
 * 时间轴行的「主体名」：组本身没有主体名时，退回触发那条新闻/事实的标题——读者要知道
 * 这一行是哪条新闻在解析。从 `analysisTimelineService` 抽出来（那份文件贴着体积门禁）。
 */
import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import type { Repository } from './analysisTimelineService'

export function triggerSubjectLabel(deps: { repository: Repository }, run: AnalysisRun): string | null {
  const snapshot = deps.repository.getSnapshot?.(run.snapshotId) as
    Readonly<{ trigger?: { factId: string }; facts?: readonly Readonly<{ factId: string; subjectLabel?: string }>[] }> | undefined
  if (!snapshot?.trigger) return null
  const fact = snapshot.facts?.find(candidate => candidate.factId === snapshot.trigger!.factId)
  return fact?.subjectLabel?.trim() || null
}

