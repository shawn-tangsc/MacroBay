import { describe, expect, it, vi } from 'vitest'

import {
  createReleaseValueLookupFromHooks, releaseValueLookupAbsence, releaseValueLookupTool
} from './releaseValueLookupPort'
import { releaseValueUnavailableReasons, type ReleaseValueExpectation } from './releaseValueEvidence'

const expectation: ReleaseValueExpectation = {
  country: 'US',
  metricKey: 'US.CORE_PCE.SA.YOY',
  metricName: '核心 PCE 年率',
  period: '2026-10',
  releaseDate: '2026-11-25',
  measure: 'actual'
}

// 与平台 `WebSearchResult` 同形（title/content/url/sourceInput 都必填）。
const result = {
  title: 'Core PCE October 2026',
  url: 'https://www.bea.gov/news/2026/core-pce-october',
  content: '美国 2026-10 核心 PCE 年率 公布值 3.3%，高于市场预期 3.2%。',
  sourceInput: 'US 核心 PCE 年率 2026-10 2026-11-25 actual'
}

function hooks(enabled: boolean, authorized: string | null = '2026-12-01T00:00:00.000Z', ready = true) {
  // 平台口子的入参是 `{ keywords: string[] }`，与真实签名同形（不靠 any 混过去）。
  const searchWeb = vi.fn(async (_request: Readonly<{ keywords: string[] }>) => ({ results: [result] }))
  return {
    searchWeb,
    value: {
      hooks: { searchWeb, isWebSearchProviderReady: async () => ready },
      getSettingsView: async () => ({ settings: { webSearchEnabled: enabled, webSearchAuthorizedAt: authorized } }),
      now: () => '2026-12-07T11:00:00.000Z'
    }
  }
}

describe('createReleaseValueLookupFromHooks', () => {
  it('calls the platform search once and returns a write-back shaped evidence record', async () => {
    const setup = hooks(true)
    const lookup = createReleaseValueLookupFromHooks(setup.value)!
    const found = await lookup(expectation)

    expect(setup.searchWeb).toHaveBeenCalledTimes(1)
    expect(found.state).toBe('found')
    if (found.state !== 'found') return
    expect(found.evidence).toMatchObject({ value: '3.3%', domain: 'www.bea.gov', period: '2026-10' })
  })

  it('sends nothing when the reader has not turned web search on or never authorized it', async () => {
    /* 「没开」不是「网上没有」：一个该等开关，一个该等下一小时；两者在审计里必须分开。 */
    for (const setup of [hooks(false), hooks(true, null), hooks(true, undefined as never, false)]) {
      setup.searchWeb.mockClear()
      const lookup = createReleaseValueLookupFromHooks(setup.value)!
      expect(await lookup(expectation)).toEqual({ state: 'unavailable', reason: 'not-enabled' })
      expect(setup.searchWeb).not.toHaveBeenCalled()
    }
  })

  it('returns undefined when the host gave no search port at all, so the caller can tell it apart', () => {
    const lookup = createReleaseValueLookupFromHooks({
      hooks: {},
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } })
    })
    // 没有口子 ≠ 搜不到：调用方据此把待补行留到下一轮，而不是记一条「没找到」。
    expect(lookup).toBeUndefined()
  })

  it('keeps "no means" apart from "searched and nothing was there" and from "turned off"', async () => {
    /* Chief 2026-12-07：两边对「没手段」和「网上没有」的理解不许分叉。
       ——没口子 → undefined（记 no-means）；有口子但关着 → not-enabled；真搜了没有 → not-found。 */
    expect(releaseValueLookupAbsence.noMeans).toBe('no-means')
    expect(releaseValueLookupAbsence.notEnabled).toBe('not-enabled')
    // `no-means` 不是一次检索的结果，所以不许混进结果闭集里——混进去就等于说「搜过了」。
    expect(releaseValueUnavailableReasons).toContain('not-enabled')
    expect(releaseValueUnavailableReasons).not.toContain('no-means')

    // 没口子：不产出 lookup（不是 not-found）。
    expect(createReleaseValueLookupFromHooks({
      hooks: undefined,
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } })
    })).toBeUndefined()

    // 有口子但关着：not-enabled（不是 undefined，也不是 not-found）。
    const off = hooks(false)
    expect(await createReleaseValueLookupFromHooks(off.value)!(expectation))
      .toEqual({ state: 'unavailable', reason: 'not-enabled' })

    // 真搜了、网上没有：not-found。
    const empty = createReleaseValueLookupFromHooks({
      hooks: { searchWeb: async () => ({ results: [] }) },
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } }),
      now: () => '2026-12-07T11:00:00.000Z'
    })!
    expect(await empty(expectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })

  it('freezes the tool identity in one place', () => {
    expect(releaseValueLookupTool.id).toBe('search_release_value')
    expect(releaseValueLookupTool.handlerId).toBe('market-intelligence.search-release-value')
    expect(releaseValueLookupTool.timeoutMs).toBeGreaterThan(0)
  })
})
