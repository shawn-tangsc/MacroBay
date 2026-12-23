import type { AgentFact } from '@platform/ai/analysis-run'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import {
  safeProject,
  safeQuery,
  type AnalysisDomain,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import { projectFunding, projectFuturesCrowding } from './fundingDomainProjection'
import { projectDerivativesAnalysisExtras } from './derivativesAnalysisExtrasProjection'

/**
 * `funding` 这一域在分析上下文里的**装配**：两条读数一起取、投影一次、再叠合约拥挤度。
 *
 * B1-derivatives-2 迁入本包（§4.2.1）：调用方把读口服务对象按最小结构接口直接传入，
 * 能力包不 import 产品、不建端口/注册；语句、顺序、缺口码与容错位置保持原样。
 */
export async function projectFundingDomain(input: Readonly<{
  queryService: FundingDomainQueryService
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
}>): Promise<void> {
  const { queryService, asOf, facts, caveats, observations } = input
  // The two halves of the same source are read together: a funding rate without the open
  // interest behind it cannot tell deleveraging from crowding, which is the whole point.
  const [result, positioning] = await Promise.all([
    safeQuery(() => queryService.queryFundingRateHistory({ asOf })),
    safeQuery(() => queryService.queryOpenInterestHistory({ asOf, window: '24h' }))
  ])
  safeProject(() => projectFunding(result, positioning, asOf, facts, caveats, observations), observations, 'funding', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  /**
   * 合约拥挤度两项（2026-12-07，用户拍板、架构师定条件）：只进第 1 问、只作上下文，不作触发。
   * 没配 0xRouter 就**一次请求都不发**，只记「没配」缺口——这个安装本来就没开这项能力，
   * 记成「读失败」会把安静的一天读成坏掉的源。
   * 请求量：多空比两个资产各 3 次 + 足迹图一次 2 次 = 8 次/轮（源限频 10 次/60 秒，
   * 与看板那三行共用额度；超了会记 `http-429`，不静默）。
   */
  if (queryService.hasFuturesCrowding?.() === true) {
    // **只读库**：分析运行期间不现取，避免与界面抢 10 次/60 秒；过期就是缺口。
    const snapshot = queryService.queryFuturesCrowdingSnapshot === undefined
      ? undefined
      : await safeQuery(() => queryService.queryFuturesCrowdingSnapshot!({ asOf }))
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

  /**
   * X4（2026-12-24，d77c73e 用户已同意强平带进分析快照）：premiumIndex 预估费率/基差、
   * 强平带估算、三组分位。读口没配这一口（老装配/测试）就跳过；配了但读失败由 safeProject 记缺口。
   */
  if (queryService.queryAnalysisExtras !== undefined) {
    const extras = await safeQuery(() => queryService.queryAnalysisExtras!({ asOf }))
    safeProject(
      () => projectDerivativesAnalysisExtras({ extras, asOf, facts, caveats }),
      observations, 'funding', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
    )
  }
}
