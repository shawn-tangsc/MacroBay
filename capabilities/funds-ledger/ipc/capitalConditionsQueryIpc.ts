import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { etfFlowStaleAfterMs } from '../browser'
import {
  capitalConditionsSnapshotPolicy,
  isCanonicalCapitalConditionsSnapshotTime,
  isValidCapitalConditionsDailyFlows,
  isVisibleEtfPublicSnapshot,
  isWithinCapitalConditionsSnapshotDtoBudget,
  toEtfPublicSnapshot
} from '../contracts/capitalConditionsQueryContracts'
import type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult
} from '../contracts/capitalConditionsQueryTypes'
import { FUNDS_LEDGER_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'

/**
 * 资金面快照 IPC（B1）：输入/输出整形与形状校验从产品
 * `ipc/registerIntelligencePublicQueryIpc.ts` 迁入本包；productId 由产品注册接线显式传入，
 * 能力包不认识产品名、也不 import 产品类型。
 *
 * 读不到 / 形状不过 / handler 抛错都只回 unavailable，绝不把畸形数据透给渲染层；诊断行只记
 * asOf / 终态 / 原因码，不带读数正文、不带密钥。
 */

export type CapitalConditionsIpcDiagnostic = Readonly<{
  asOf?: string
  state?: string
  failureCode?: string
  stage?: string
  reason?: string
}>

export type CapitalConditionsIpcQueryService = Readonly<{
  queryCapitalConditionsSnapshot: (
    input: CapitalConditionsSnapshotQueryInput
  ) => Promise<CapitalConditionsSnapshotResult>
}>

export function registerCapitalConditionsQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  queryService: () => CapitalConditionsIpcQueryService,
  onDiagnostic?: (fields: CapitalConditionsIpcDiagnostic) => void
): void {
  register(productId, FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot, async (payload) => {
    try {
      const input = asCapitalConditionsSnapshotInput(payload)
      if (!input) {
        onDiagnostic?.({ stage: 'bad-payload' })
        return capitalConditionsUnavailable()
      }
      const result = capitalConditionsResult(
        await queryService().queryCapitalConditionsSnapshot(input),
        input
      )
      // 读不到时留一行（app.log）：2026-12-14 真机整卡「暂时读不到」而库里数据健康，链条上却没有
      // 任何一行能说明是哪一层拒的。这行只写 asOf / 终态 / 原因码，不带读数正文、不带密钥。
      if (result.state !== 'available') {
        onDiagnostic?.({
          asOf: input.asOf, state: result.state,
          ...('failureCode' in result ? { failureCode: result.failureCode } : {})
        })
      }
      return result
    } catch (error) {
      onDiagnostic?.({ stage: 'threw', reason: error instanceof Error ? error.message : String(error) })
      return capitalConditionsUnavailable()
    }
  })
}

function asCapitalConditionsSnapshotInput(value: unknown): CapitalConditionsSnapshotQueryInput | undefined {
  return isExactDataRecord(value, ['asOf']) && isCanonicalCapitalConditionsSnapshotTime(value.asOf) ? { asOf: value.asOf } : undefined
}

function capitalConditionsResult(value: unknown, input: CapitalConditionsSnapshotQueryInput): CapitalConditionsSnapshotResult {
  /**
   * `empty` / `unavailable` 这两支从 2026-12-13 起可能**多带一个 `etf`**：资金面那半没答上时，
   * ETF 自己的投影照样回来（服务层要用它给脉搏行状态）。但这条 IPC 的输出形状**不许变**：
   * 渲染层客户端与卡片模型各自还有一份「键必须正好这几个」的白名单，多一个键就把整张卡判成读不到。
   * 所以这里认它、然后**按老形状发出去**——投影只走服务层，不上线。
   */
  if (isCapitalResultRecord(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) return { state: 'empty', asOf: input.asOf }
  if (isCapitalResultRecord(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === capitalConditionsSnapshotPolicy.unavailableFailureCode) return capitalConditionsUnavailable()
  if (isCapitalAvailableRecord(value) && value.state === 'available' && value.asOf === input.asOf &&
    (isExactDataRecord(value.etf, ['state']) && value.etf.state === 'unavailable' || isVisibleEtfPublicSnapshot(value.etf, input.asOf, etfFlowStaleAfterMs)) &&
    isStablecoinCoreRecord(value.coreStablecoins, input.asOf) &&
    isCapitalNumberSet(value.coreStablecoins) && value.conclusion === 'partial') {
    const result: CapitalConditionsSnapshotResult = {
      state: 'available', asOf: input.asOf, etf: isVisibleEtfPublicSnapshot(value.etf, input.asOf, etfFlowStaleAfterMs) ? toEtfPublicSnapshot(value.etf, etfFlowStaleAfterMs)! : { state: 'unavailable' },
      coreStablecoins: {
        observedAt: value.coreStablecoins.observedAt as string, verifiedAt: value.coreStablecoins.verifiedAt as string,
        currentUsd: value.coreStablecoins.currentUsd as number, change1dUsd: value.coreStablecoins.change1dUsd as number,
        change1dPercent: value.coreStablecoins.change1dPercent as number, change7dUsd: value.coreStablecoins.change7dUsd as number,
        change7dPercent: value.coreStablecoins.change7dPercent as number, change30dUsd: value.coreStablecoins.change30dUsd as number,
        change30dPercent: value.coreStablecoins.change30dPercent as number,
        // 行里带当日总供给：三格与总供给都由这条序列算（用户 2026-11-25 的口径）。读侧还有
        // `isValidCapitalConditionsDailyFlows` 复核一次，所以这里的断言只是把已知形状交出去。
        ...(value.coreStablecoins.todayTotalUsd === undefined ? {} : { todayTotalUsd: value.coreStablecoins.todayTotalUsd as number }),
        ...(value.coreStablecoins.dailyFlows ? { dailyFlows: value.coreStablecoins.dailyFlows as readonly { tradingDate: string; netFlowUsd: number; totalUsd: number }[] } : {})
      }, conclusion: 'partial'
    }
    return isWithinCapitalConditionsSnapshotDtoBudget(result) ? result : capitalConditionsUnavailable()
  }
  return capitalConditionsUnavailable()
}

/** `state` 那两支的记录：基准键必须齐、只允许再多一个可选的 `etf`。 */
function isCapitalResultRecord(value: unknown, base: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const fields = Object.getOwnPropertyNames(value)
  return fields.length >= base.length && fields.length <= base.length + 1 &&
    base.every((field) => fields.includes(field)) &&
    fields.every((field) => base.includes(field) || field === 'etf') &&
    isExactDataRecord(value, fields)
}

function isCapitalAvailableRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const fields = Object.getOwnPropertyNames(value)
  const expected = ['state', 'asOf', 'etf', 'coreStablecoins', 'conclusion']
  return fields.length === expected.length &&
    isExactDataRecord(value, fields) && expected.every((field) => fields.includes(field))
}

function isCapitalNumberSet(value: Record<string, unknown>): boolean {
  return isCanonicalCapitalConditionsSnapshotTime(value.observedAt) && isCanonicalCapitalConditionsSnapshotTime(value.verifiedAt) &&
    value.observedAt <= value.verifiedAt && ['currentUsd', 'change1dUsd', 'change1dPercent', 'change7dUsd', 'change7dPercent', 'change30dUsd', 'change30dPercent']
      .every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && !Object.is(value[key], -0))
}

function isStablecoinCoreRecord(value: unknown, asOf: string): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const fields = Object.getOwnPropertyNames(value)
  const required = ['observedAt', 'verifiedAt', 'currentUsd', 'change1dUsd', 'change1dPercent', 'change7dUsd', 'change7dPercent', 'change30dUsd', 'change30dPercent']
  /** 可选键：逐日序列，与**今日盘中**总供给（2026-11-28 起，读者要看今天）。 */
  const optional = ['dailyFlows', 'todayTotalUsd']
  if (fields.length < required.length || fields.length > required.length + optional.length) return false
  if (!isExactDataRecord(value, fields) || !required.every((field) => fields.includes(field))) return false
  if (fields.includes('dailyFlows') && !isValidCapitalConditionsDailyFlows(value.dailyFlows, asOf)) return false
  // 盘中总供给给了就必须是个能显示的正数；给不出就用「缺席」表示拿不到，不许填 0。
  if (fields.includes('todayTotalUsd') && (typeof value.todayTotalUsd !== 'number' || !Number.isFinite(value.todayTotalUsd) || value.todayTotalUsd <= 0)) return false
  return fields.every((field) => required.includes(field) || optional.includes(field))
}

function capitalConditionsUnavailable(): Extract<CapitalConditionsSnapshotResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode }
}

function isExactDataRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const names = Object.getOwnPropertyNames(value)
    return names.length === fields.length && fields.every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor?.enumerable === true && 'value' in descriptor
    })
  } catch {
    return false
  }
}
