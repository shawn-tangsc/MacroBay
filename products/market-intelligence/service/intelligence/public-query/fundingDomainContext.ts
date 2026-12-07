import type { AgentFact, AnalysisDomain } from '../../../contracts/marketAnalysisContracts'
import { safeProject, type MarketAnalysisDomainObservation } from './domainObservationMerge'
import {
  projectFunding,
  projectFuturesCrowding
} from './marketAnalysisContextProjection'
import { safeQuery } from './marketAnalysisContextSupport'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisCaveats'
import type { MarketIntelligencePublicQueryService as PublicQueryService } from './publicQueryService'

/**
 * `funding` 这一域在分析上下文里的**装配**：两条读数一起取、投影一次、再叠合约拥挤度。
 *
 * 从 `marketAnalysisContextQuery` 搬出来（2026-12-08）：那个文件是体积基线里的 301 行，而
 * `2352bdcfc`「S-D 合约拥挤度 14 条进第 1 问」在这段里加了 25 行，把它推到 326——基线只许变短，
 * 一涨就变成「谁碰这个文件谁被钩子拒」。所以把这一域的装配整块搬到这里，原文件回到基线内。
 *
 * **只搬地方，没改行为**：语句、顺序、注释、缺口码、容错位置全都是原样。合约拥挤度那 14 条的
 * metric 名、单位与阈值仍各在 `contracts/futuresCrowdingFacts.ts` 与投影里，这里只负责调用。
 */
type FundingDomainQueryService = Pick<PublicQueryService, 'queryFundingRateHistory' | 'queryOpenInterestHistory'> &
  /**
   * 合约拥挤度两项（2026-12-07）：同样可选——没配 0xRouter 的接线里它们不存在，投影只记「没配」。
   */
  Partial<Pick<PublicQueryService, 'hasFuturesCrowding' | 'queryFuturesCrowdingSnapshot'>>

export async function projectFundingDomain(input: Readonly<{
  publicQueryService: FundingDomainQueryService
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
}>): Promise<void> {
  const { publicQueryService, asOf, facts, caveats, observations } = input
  // The two halves of the same source are read together: a funding rate without the open
  // interest behind it cannot tell deleveraging from crowding, which is the whole point.
  const [result, positioning] = await Promise.all([
    safeQuery(() => publicQueryService.queryFundingRateHistory({ asOf })),
    safeQuery(() => publicQueryService.queryOpenInterestHistory({ asOf, window: '24h' }))
  ])
  safeProject(() => projectFunding(result, positioning, asOf, facts, caveats, observations), observations, 'funding', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  /**
   * 合约拥挤度两项（2026-12-07，用户拍板、架构师定条件）：只进第 1 问、只作上下文，不作触发。
   * 没配 0xRouter 就**一次请求都不发**，只记「没配」缺口——这个安装本来就没开这项能力，
   * 记成「读失败」会把安静的一天读成坏掉的源。
   * 请求量：多空比两个资产各 3 次 + 足迹图一次 2 次 = 8 次/轮（源限频 10 次/60 秒，
   * 与看板那三行共用额度；超了会记 `http-429`，不静默）。
   */
  if (publicQueryService.hasFuturesCrowding?.() === true) {
    // **只读库**：分析运行期间不现取，避免与界面抢 10 次/60 秒；过期就是缺口。
    const snapshot = publicQueryService.queryFuturesCrowdingSnapshot === undefined
      ? undefined
      : await safeQuery(() => publicQueryService.queryFuturesCrowdingSnapshot!({ asOf }))
    const latestClosePrice = positioning?.state === 'available' ? positioning.latestClosePrice : undefined
    safeProject(
      () => projectFuturesCrowding({
        configured: true,
        ...(snapshot === undefined ? {} : { snapshot }),
        ...(latestClosePrice === undefined ? {} : { latestClosePrice })
      }, asOf, facts, caveats),
      observations, 'funding', MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingUnavailable
    )
  } else caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingNotConfigured)
}
