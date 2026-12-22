import type { AnalysisDomain, EventGroup, EventGroupType } from '@capabilities/briefing/browser'
import type { AnalysisChange, EventGroupService } from '@platform/ai/analysis-run/run/eventGroupService'

type NewsChange = AnalysisChange<AnalysisDomain, EventGroupType>
type NewsEventGroupService = EventGroupService<AnalysisDomain, EventGroupType>
type NewsChangeResolution =
  | Readonly<{ state: 'change'; change: NewsChange; newsItem?: boolean }>
  | Readonly<{ state: 'item-title-missing' }>
  | Readonly<{ state: 'await-verdict' }>
  | Readonly<{ state: 'not-an-item' }>
  | Readonly<{ state: 'undecidable'; reasonCode: string; detail: Readonly<{ dataDomain?: string; sourceId: string; itemId: string }> }>

/**
 * 按条解读建组：已有组复用，没有就按**意图 `news`** 解析出一条变化再建。
 *
 * 为什么意图必须在这里显式给：读者的点击问的是「这一条讲了什么」，不是「这个数据域够不够格
 * 进市场快照」。新闻源的数据域登记成 `crypto-market`（与市场状态、TVL 同类），按域判必然落空
 * ——2026-12-02 那次「右键 AI 分析从来没成功过」就是这里，准入过了、建组却建不出来。
 *
 * 为什么单独成文件：`registerMarketAnalysisRuntime` 贴着体积门禁，而这段有自己的两条判据
 * （已有组必须复用、其余三种结局都不许建组），放在运行时里既读不出重点，也让它继续变长。
 */
export function createNewsInterpretationGroupEnsurer(deps: Readonly<{
  repository: Readonly<{
    listEventGroups: () => readonly EventGroup[]
    appendEventGroup: (group: EventGroup) => void
  }>
  groups: Pick<NewsEventGroupService, 'create'>
  resolveChange: (payload: unknown, intent?: 'market' | 'news') => Promise<NewsChangeResolution>
}>): (itemId: string) => Promise<EventGroup | undefined> {
  return async function ensureGroup(itemId: string): Promise<EventGroup | undefined> {
    // 已有组复用；新建必须落库——不落库时冻结查不到组，会被误判成「证据建不出来」。
    const existing = deps.repository.listEventGroups().find(candidate => candidate.eventRefs.includes(itemId))
    if (existing) return existing
    const resolved = await deps.resolveChange({ changeId: itemId }, 'news')
    // 只认「进分析」这一条；其余结局（不是条目 / 标题没落库 / 等判定 / 明确拒绝）都不建组——
    // 拒绝那一条已经由解析器写在日志里，这里不再猜一次。
    if (resolved.state !== 'change') return undefined
    const group = deps.groups.create(resolved.change)
    deps.repository.appendEventGroup(group)
    return group
  }
}
