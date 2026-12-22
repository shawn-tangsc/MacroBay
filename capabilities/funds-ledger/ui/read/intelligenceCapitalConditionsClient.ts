/**
 * 资金面快照的渲染层读口（B1：从产品 `shared/ipc/intelligenceCapitalConditionsClient.ts` 迁入）。
 *
 * 只写方法 id、不写产品 id：经平台 `invokeRegisteredMethod` 查生成路由表调用；旧产品路径留薄转发壳。
 * 读回的每一次都按同一份契约校验（与主进程 handler 的 sanitizer 同口径），形状不符一律
 * `unavailable`，不把半份数据画上卡。
 */
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import {
  capitalConditionsSnapshotPolicy,
  isValidCapitalConditionsDailyFlows,
  isCanonicalCapitalConditionsSnapshotTime,
  isVisibleEtfPublicSnapshot,
  isWithinCapitalConditionsSnapshotDtoBudget,
  toEtfPublicSnapshot
} from '../../contracts/capitalConditionsQueryContracts'
import type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult
} from '../../contracts/capitalConditionsQueryTypes'
import { FUNDS_LEDGER_PUBLIC_QUERY_METHODS } from '../../contracts/publicQueryMethods'
import { etfFlowStaleAfterMs } from '../../browser'

export type IntelligenceCapitalConditionsClient = {
  querySnapshot: (input: CapitalConditionsSnapshotQueryInput) => Promise<CapitalConditionsSnapshotResult>
}

export const intelligenceCapitalConditionsClient: IntelligenceCapitalConditionsClient = {
  async querySnapshot(input) {
    try {
      if (!isInput(input)) return unavailable()
      return sanitize(await invokeRegisteredMethod(FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot, { asOf: input.asOf }), input)
    } catch {
      return unavailable()
    }
  }
}

function isInput(value: unknown): value is CapitalConditionsSnapshotQueryInput {
  return isExactRecord(value, ['asOf']) && isCanonicalCapitalConditionsSnapshotTime(value.asOf)
}

function sanitize(value: unknown, input: CapitalConditionsSnapshotQueryInput): CapitalConditionsSnapshotResult {
  if (isExactRecord(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) return Object.freeze({ state: 'empty', asOf: input.asOf })
  if (isExactRecord(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === capitalConditionsSnapshotPolicy.unavailableFailureCode) return unavailable()
  if (!isAvailableRecord(value) || value.state !== 'available' || value.asOf !== input.asOf) return unavailable()
  const core = value.coreStablecoins
  // 窗口字段各自可缺席（窗口天数不够 → 界面显示「暂时读不到」）；键集只认这十项。
  // 第十一颗是「今日盘中」总供给（2026-11-28）。这一层、主进程那层、模型那层是三份独立的键白名单，
  // 漏一份整条结果就被判不可用——卡上「暂时读不到」、两张表全空。
  const allowedCoreKeys = new Set(['observedAt', 'verifiedAt', 'currentUsd', 'dailyFlows', 'todayTotalUsd', 'change1dUsd', 'change1dPercent', 'change7dUsd', 'change7dPercent', 'change30dUsd', 'change30dPercent'])
  const windowKeys = ['change1dUsd', 'change1dPercent', 'change7dUsd', 'change7dPercent', 'change30dUsd', 'change30dPercent'] as const
  if (!isAllowedRecord(core, allowedCoreKeys) ||
    !isCanonicalCapitalConditionsSnapshotTime(core.observedAt) || !isCanonicalCapitalConditionsSnapshotTime(core.verifiedAt) || core.observedAt > core.verifiedAt ||
    !isDisplayCoreNumber(core.currentUsd) ||
    !windowKeys.every((key) => core[key] === undefined || isDisplayCoreNumber(core[key])) ||
    // 盘中总供给：缺席可以（拿不到），给了就必须是正数；0 在这个量级上只可能是坏数据。
    (core.todayTotalUsd !== undefined && (!isDisplayCoreNumber(core.todayTotalUsd) || core.todayTotalUsd <= 0)) ||
    (core.dailyFlows !== undefined && !isValidCapitalConditionsDailyFlows(core.dailyFlows, input.asOf))) return unavailable()
  const etf = value.etf
  const safeEtf = isVisibleEtfPublicSnapshot(etf, input.asOf, etfFlowStaleAfterMs)
    ? toEtfPublicSnapshot(etf, etfFlowStaleAfterMs)
    : undefined
  if ((!isExactRecord(etf, ['state']) || etf.state !== 'unavailable') && !safeEtf) return unavailable()
  if (value.conclusion !== 'partial') return unavailable()
  const result = Object.freeze({
    state: 'available', asOf: input.asOf, etf: safeEtf ?? { state: 'unavailable' },
    coreStablecoins: Object.freeze({
      observedAt: core.observedAt as string, verifiedAt: core.verifiedAt as string,
      currentUsd: core.currentUsd as number,
      ...(core.todayTotalUsd === undefined ? {} : { todayTotalUsd: core.todayTotalUsd as number }),
      ...(core.change1dUsd === undefined ? {} : { change1dUsd: core.change1dUsd as number }),
      ...(core.change1dPercent === undefined ? {} : { change1dPercent: core.change1dPercent as number }),
      ...(core.change7dUsd === undefined ? {} : { change7dUsd: core.change7dUsd as number }),
      ...(core.change7dPercent === undefined ? {} : { change7dPercent: core.change7dPercent as number }),
      ...(core.change30dUsd === undefined ? {} : { change30dUsd: core.change30dUsd as number }),
      ...(core.change30dPercent === undefined ? {} : { change30dPercent: core.change30dPercent as number }),
      ...(core.dailyFlows ? { dailyFlows: core.dailyFlows } : {})
    }),
    conclusion: 'partial'
  }) as CapitalConditionsSnapshotResult
  return isWithinCapitalConditionsSnapshotDtoBudget(result) ? result : unavailable()
}

function isAvailableRecord(value: unknown): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object') return false
    const names = Object.getOwnPropertyNames(value)
    const required = ['state', 'asOf', 'etf', 'coreStablecoins', 'conclusion']
    return isExactRecord(value, names) && required.every((field) => names.includes(field)) &&
      names.every((name) => required.includes(name))
  } catch {
    return false
  }
}

function isAllowedRecord(value: unknown, allowed: ReadonlySet<string>): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
  const names = Object.getOwnPropertyNames(value)
  return names.length > 0 && names.every((name) => allowed.has(name)) &&
    ['observedAt', 'verifiedAt', 'currentUsd'].every((name) => Object.getOwnPropertyDescriptor(value, name)?.enumerable === true)
}

function isDisplayCoreNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
}

function isExactRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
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

function unavailable(): Extract<CapitalConditionsSnapshotResult, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable', failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode })
}
