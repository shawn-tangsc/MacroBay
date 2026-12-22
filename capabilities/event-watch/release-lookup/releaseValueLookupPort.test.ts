import { describe, expect, it, vi } from 'vitest'

import {
  createReleaseValueLookupFromHooks, releaseValueLookupAbsence, releaseValueLookupTool
} from '@capabilities/event-watch'
import { releaseValueUnavailableReasons, type ReleaseValueExpectation } from '@capabilities/event-watch'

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

  /**
   * **四种「发不出去」分开记**（2026-12-10 真机）：以前全折成一个 `not-enabled`，于是
   * 「丑牛取证永远 no-means」查了半天才定位到是装配没透传 `searchWeb`。
   */
  it('四档原因各自成立：没接线 / 开关关 / 没授权 / 供应商没就绪', async () => {
    const cases = [
      { name: 'host-hook-missing', setup: undefined, expected: 'host-hook-missing' },
      { name: 'search-disabled', setup: hooks(false), expected: 'search-disabled' },
      { name: 'not-authorized', setup: hooks(true, null), expected: 'not-authorized' },
      { name: 'provider-not-ready', setup: hooks(true, undefined as never, false), expected: 'provider-not-ready' }
    ] as const
    for (const entry of cases) {
      const setup = entry.setup
      const lookup = createReleaseValueLookupFromHooks(setup === undefined
        ? { hooks: {}, getSettingsView: async () => ({ settings: { webSearchEnabled: true } }) }
        : setup.value)!
      expect(await lookup(expectation), entry.name).toEqual({ state: 'unavailable', reason: entry.expected })
      // 一档都不许真发请求；也不许记成 not-found（那等于说「搜过了、网上没有」）。
      if (setup !== undefined) expect(setup.searchWeb).not.toHaveBeenCalled()
    }
  })

  it('宿主没给检索口：给一支「一调就答 host-hook-missing」的 lookup，理由进审计', () => {
    const lookup = createReleaseValueLookupFromHooks({
      hooks: {},
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } })
    })
    // 没有口子 ≠ 搜不到：调用方据此记「没有可用手段」，而且现在能记清是**哪一档**。
    expect(lookup).toBeDefined()
    return expect(lookup!(expectation)).resolves.toEqual({ state: 'unavailable', reason: 'host-hook-missing' })
  })

  it('keeps "no means" apart from "searched and nothing was there" and from "turned off"', async () => {
    /* Chief 2026-12-07：两边对「没手段」和「网上没有」的理解不许分叉。
       ——没口子 → undefined（记 no-means）；有口子但关着 → not-enabled；真搜了没有 → not-found。 */
    expect(releaseValueLookupAbsence.noMeans).toBe('no-means')
    expect(releaseValueLookupAbsence.notEnabled).toBe('not-enabled')
    // `no-means` 不是一次检索的结果，所以不许混进结果闭集里——混进去就等于说「搜过了」。
    expect(releaseValueUnavailableReasons).toContain('not-enabled')
    expect(releaseValueUnavailableReasons).not.toContain('no-means')

    // 没口子：答 host-hook-missing（不是 not-found，也不再是一个笼统的词）。
    expect(await createReleaseValueLookupFromHooks({
      hooks: undefined,
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } })
    })!(expectation)).toEqual({ state: 'unavailable', reason: 'host-hook-missing' })

    // 有口子但关着：search-disabled（不是 undefined，也不是 not-found）。
    const off = hooks(false)
    expect(await createReleaseValueLookupFromHooks(off.value)!(expectation))
      .toEqual({ state: 'unavailable', reason: 'search-disabled' })

    // 真搜了、网上没有：not-found。
    const empty = createReleaseValueLookupFromHooks({
      hooks: { searchWeb: async () => ({ results: [] }) },
      getSettingsView: async () => ({ settings: { webSearchEnabled: true, webSearchAuthorizedAt: '2026-12-01T00:00:00.000Z' } }),
      now: () => '2026-12-07T11:00:00.000Z'
    })!
    expect(await empty(expectation)).toEqual({ state: 'unavailable', reason: 'not-found' })
  })

  it('freezes the tool identity in one place (full handlerId is composed by the platform)', () => {
    expect(releaseValueLookupTool.id).toBe('search_release_value')
    expect('handlerId' in releaseValueLookupTool).toBe(false)
    expect(releaseValueLookupTool.timeoutMs).toBeGreaterThan(0)
  })
})
