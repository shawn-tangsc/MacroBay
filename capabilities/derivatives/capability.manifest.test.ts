import { describe, expect, it } from 'vitest'

import { DERIVATIVES_PUBLIC_QUERY_METHODS } from './contracts/publicQueryMethods'
import { FUTURES_CROWDING_JOB_IDS, POSITIONING_SIGNAL_JOB_ID } from './contracts/derivativesIdentity'
import { derivativesCapabilityManifest } from './capability.manifest'
import { derivativesReadPorts } from './index'

/**
 * §4.1.19 声明守卫：jobs / 公开读口 entrypoints 与包内实现（方法 id、作业 id 常量）一一对应。
 * 声明跑在实现前面会长出假入口；改一处漏同步即红。
 */
const READ_PORT_ENTRYPOINTS = [
  'query_funding_rate_history',
  'query_open_interest_history',
  'query_long_short_ratio',
  'query_liquidation_map_reference',
  'query_footprint_density',
  'query_cockpit_readings',
  'query_cockpit_extras',
  'query_futures_crowding_snapshot'
] as const

describe('derivatives capability.manifest 声明', () => {
  it('jobs 声明与采集 / 触发作业 id 逐项一致', () => {
    const declared = (derivativesCapabilityManifest.jobs ?? []).map(job => job.id).sort()
    expect(declared).toEqual([...Object.values(FUTURES_CROWDING_JOB_IDS), POSITIONING_SIGNAL_JOB_ID].sort())
    expect(declared).toHaveLength(4)
  })

  it('公开读口 entrypoints 全部声明且为 public', () => {
    const byId = new Map((derivativesCapabilityManifest.entrypoints ?? []).map(entry => [entry.id, entry]))
    for (const id of READ_PORT_ENTRYPOINTS) {
      expect(byId.get(id)?.access, id).toBe('public')
    }
    // 两个工具入口保留原样（tool + handler 都在包内）。
    for (const id of ['get_open_interest_history', 'get_funding_rate_history']) {
      expect(byId.get(id)?.tool, id).toBeDefined()
      expect(byId.get(id)?.handler, id).toBeDefined()
    }
  })

  it('按需读方法七条各有对应的公开读口声明', () => {
    const entrypointIds = new Set((derivativesCapabilityManifest.entrypoints ?? []).map(entry => entry.id))
    const snapshot = (key: string): string => key.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase()
    for (const key of Object.keys(DERIVATIVES_PUBLIC_QUERY_METHODS)) {
      expect(entrypointIds.has(snapshot(key)), `${key} → ${snapshot(key)}`).toBe(true)
    }
  })

  it('runtime.configure 指向包内 configureDerivativesRuntime', () => {
    expect(derivativesCapabilityManifest.runtime?.configure).toEqual({
      module: './index.ts',
      export: 'configureDerivativesRuntime'
    })
  })

  it('readPorts 指向包内 derivativesReadPorts（嵌套 funding），runtime.reads 声明三家必需读口', () => {
    expect(derivativesCapabilityManifest.readPorts).toEqual({
      module: './index.ts',
      export: 'derivativesReadPorts'
    })
    expect(derivativesCapabilityManifest.runtime?.reads).toEqual(['event-watch', 'funds-ledger', 'market-watch'])
    const funding = derivativesReadPorts.funding
    for (const method of [
      'queryFundingRateHistory',
      'queryOpenInterestHistory',
      'hasFuturesCrowding',
      'queryFuturesCrowdingSnapshot'
    ] as const) {
      expect(typeof funding[method], method).toBe('function')
    }
    // 嵌套 `funding` 键：四个方法不拍平到顶层（sentiment 曾按扁平取，登记后必须改取 `.funding`）。
    expect(derivativesReadPorts).not.toHaveProperty('queryFundingRateHistory')
  })

  it('ipc 声明覆盖 7 条 derivatives 通道且 channel 与 DERIVATIVES_PUBLIC_QUERY_METHODS 一致', () => {
    const declared = derivativesCapabilityManifest.ipc ?? []
    expect(declared).toHaveLength(Object.keys(DERIVATIVES_PUBLIC_QUERY_METHODS).length)
    expect(declared.map(entry => entry.channel).sort()).toEqual(Object.values(DERIVATIVES_PUBLIC_QUERY_METHODS).sort())
    expect(new Set(declared.map(entry => entry.id)).size).toBe(declared.length)
  })
})
