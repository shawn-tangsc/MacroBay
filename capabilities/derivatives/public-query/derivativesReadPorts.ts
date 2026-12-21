import {
  fundingRateHistoryPolicy,
  type FundingRateHistoryQueryInput
} from '../contracts/fundingRateHistoryContracts'
import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import type { FuturesCrowdingSnapshotData } from '../contracts/futuresCrowdingFacts'
import { openInterestUnavailable } from '../contracts/openInterestHistory'
import { queryFundingRateHistoryAsync } from '../funding-rate/fundingRateHistoryQuery'
import { queryOpenInterestHistoryAsync } from '../open-interest/openInterestHistoryQuery'
import type { FundingRateHistoryStore } from '../store/fundingRateHistoryStore'
import type { PerpetualPositioningStore } from '../store/perpetualPositioningStore'

/**
 * derivatives 的进程内公开读口对象（§4.1.19 ① / §4.1.20.2，manifest `readPorts` 指向这里）。
 *
 * 本能力对外只提供 `funding` 一域：资金费率历史、永续持仓历史与合约拥挤度快照
 * （`FundingDomainQueryService` 的四个成员）。查询本体在本包（`funding-rate/`、`open-interest/`、
 * `futures-crowding/`），存储与是否接入拥挤度源由装配注入：`configureDerivativesReadPorts`。
 *
 * 未配置时按产品旧口径回复显式 unavailable（同一失败码），不当成空读数；`hasFuturesCrowding`
 * 回答 false（没配拥挤度源时一次请求都不发）。读口对象不做可导出的 setter，装配只调配置函数。
 */
export type DerivativesReadPortInput = Readonly<{
  fundingRateHistoryStore?: Pick<FundingRateHistoryStore, 'read'>
  perpetualPositioningStore?: Pick<PerpetualPositioningStore, 'read'>
  /** 这台机器有没有配 0xRouter（合约拥挤度三项共用一份凭据）。 */
  hasFuturesCrowding?: () => boolean
  /** 只读库的合约拥挤度快照（不现取）；缺省表示没有这条读口。 */
  queryFuturesCrowdingSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<FuturesCrowdingSnapshotData>
}>

export type DerivativesReadPorts = Readonly<{
  funding: FundingDomainQueryService
}>

const UNAVAILABLE_FUNDING: FundingDomainQueryService = Object.freeze({
  queryFundingRateHistory: async () => ({
    state: 'unavailable' as const,
    failureCode: fundingRateHistoryPolicy.unavailableFailureCode
  }),
  queryOpenInterestHistory: async () => openInterestUnavailable(),
  hasFuturesCrowding: () => false,
  queryFuturesCrowdingSnapshot: async () => ({ state: 'unavailable' as const })
})

export function createDerivativesReadPorts(input: DerivativesReadPortInput = {}): DerivativesReadPorts {
  const funding: FundingDomainQueryService = Object.freeze({
    queryFundingRateHistory: async (queryInput) => input.fundingRateHistoryStore === undefined
      ? { state: 'unavailable' as const, failureCode: fundingRateHistoryPolicy.unavailableFailureCode }
      : queryFundingRateHistoryAsync({ ...queryInput, store: input.fundingRateHistoryStore }),
    queryOpenInterestHistory: async (queryInput) => input.perpetualPositioningStore === undefined
      ? openInterestUnavailable()
      : queryOpenInterestHistoryAsync({ ...queryInput, store: input.perpetualPositioningStore }),
    hasFuturesCrowding: () => input.hasFuturesCrowding?.() ?? false,
    queryFuturesCrowdingSnapshot: async (queryInput) => input.queryFuturesCrowdingSnapshot === undefined
      ? { state: 'unavailable' as const }
      : input.queryFuturesCrowdingSnapshot(queryInput)
  })
  return Object.freeze({ funding })
}

let configuredReadPort: DerivativesReadPorts | undefined

/** 平台/产品装配在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureDerivativesReadPorts(input: DerivativesReadPortInput | undefined): void {
  configuredReadPort = input === undefined ? undefined : createDerivativesReadPorts(input)
}

export function derivativesReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

function fundingReadPort(): FundingDomainQueryService {
  return configuredReadPort?.funding ?? UNAVAILABLE_FUNDING
}

/** manifest `readPorts` 指向的对象：其他能力经 `ports.readPorts.get('derivatives')` 取 `funding`。 */
export const derivativesReadPorts: DerivativesReadPorts = Object.freeze({
  funding: Object.freeze({
    queryFundingRateHistory: (input: FundingRateHistoryQueryInput) =>
      fundingReadPort().queryFundingRateHistory(input),
    queryOpenInterestHistory: (input: Readonly<{ asOf: string; window: unknown; includeDailyCloses?: boolean }>) =>
      fundingReadPort().queryOpenInterestHistory(input),
    hasFuturesCrowding: () => fundingReadPort().hasFuturesCrowding?.() ?? false,
    queryFuturesCrowdingSnapshot: (input: Readonly<{ asOf: string }>) => {
      const port = fundingReadPort()
      if (port.queryFuturesCrowdingSnapshot === undefined) {
        return Promise.resolve({ state: 'unavailable' as const })
      }
      return port.queryFuturesCrowdingSnapshot(input)
    }
  })
})
