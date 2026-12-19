import type { AnalysisKind, EventGroup } from '@capabilities/briefing/browser'
import { interpretationKindForGroup as platformInterpretationKindForGroup } from '@platform/ai/analysis-run/run/interpretationKind'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'

/**
 * 一个事件组的手动解读属于哪条线（R39 S1）。
 *
 * 判定只看**模块身份、组与快照**，不看载荷猜：
 * - 调用方给了 `moduleId`（模块信号组）：只有 `news-sentiment` 的信号是 news；其余模块一律
 *   market。`groupType` 是**板块**（fear-greed 与 news-sentiment 同属 sentiment 板），
 *   不能拿它当线名——2026-12-19 真库两条 fear-greed correction 就是被 `groupType === 'sentiment'`
 *   判成 news，空标题进了新闻评分链。
 * - 没有 `moduleId`（手动按条解读）：`groupType === 'sentiment'` → news；
 * - 或该组已有快照带 `trigger` 指针（R37 之后由按条解读建出来的组）→ news；
 * - 其余 → market，逐字不变。
 *
 * 卡片那条旧 IPC 与新闻写端点共用这一份，避免两处各判一次。
 */
export function interpretationKindForGroup(
  group: Pick<EventGroup, 'id' | 'groupType'>,
  repository: Pick<MarketAnalysisRepository, 'listSnapshots'>,
  input?: Readonly<{ moduleId?: string | null }>
): AnalysisKind {
  return platformInterpretationKindForGroup(group, input, {
    newsModuleId: 'news-sentiment',
    newsGroupTypes: ['sentiment'],
    hasTriggerSnapshot: eventGroupId => repository.listSnapshots(eventGroupId).some(snapshot => snapshot.trigger !== undefined)
  })
}
