import type { FuturesCrowdingSnapshotData } from './futuresCrowdingFacts'
import type { DerivativesAnalysisExtras } from './derivativesAnalysisExtras'
import type { FundingRateHistoryQueryInput, FundingRateHistoryResult } from './fundingRateHistoryContracts'
import type { OpenInterestHistoryResult } from './openInterestHistory'

/**
 * `funding` 域投影需要的最小结构读口：产品把它的查询服务对象按形状直接传入，
 * 能力包不 import 产品类型、不建端口/注册（§4.2.1）。
 */
export type FundingDomainQueryService = Readonly<{
  queryFundingRateHistory: (input: FundingRateHistoryQueryInput) => Promise<FundingRateHistoryResult>
  queryOpenInterestHistory: (input: { asOf: string; window: unknown; includeDailyCloses?: boolean }) => Promise<OpenInterestHistoryResult>
  /** 这台机器有没有配 0xRouter；没配时投影一次请求都不发，只记「没配」缺口。 */
  hasFuturesCrowding?: () => boolean
  /** **只读库**的合约拥挤度快照（不现取）；过期或空由调用方记 caveat。 */
  queryFuturesCrowdingSnapshot?: (input: { asOf: string }) => Promise<FuturesCrowdingSnapshotData>
  /**
   * X4 derivatives 三块读数（premiumIndex 预估费率/基差、清算带估算、分位）。
   * 可选：老装配/测试没有这一口时投影跳过（不补假数）；装配后每块自带四态与缺口。
   */
  queryAnalysisExtras?: (input: { asOf: string }) => Promise<DerivativesAnalysisExtras>
}>
