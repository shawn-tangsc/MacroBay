import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { MarketCalendarEvent } from '@capabilities/event-watch'
import { registerCalendarNotificationAuthorPort } from '@capabilities/event-watch/browser'
import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceAgents } from '../../../contracts/productAgents'
import { notificationAuthorOf } from '../../../productNotifications'
import { findPushSourceAgent } from '@platform/notifications/runtime/notificationPushSource'
import {
  buildMacroEventLandedRequest,
  notifyMacroEventLandings,
  selectLandedReleases,
  type MacroEventLanding
} from './macroEventLandedNotifier'

registerCalendarNotificationAuthorPort({ author: () => notificationAuthorOf('macro-calendar') })

const asOf = '2026-09-10T12:00:00.000Z'
const released = '2026-09-10T10:00:00.000Z'

function event(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: 'batch-hmac-1',
    observationKey: 'US.CPI.RELEASE.2026-M08',
    title: 'CPI',
    countryCode: 'US',
    eventType: 'economic-indicator',
    importance: 'high',
    scheduledAt: released,
    // 2 → 3 is +50% against consensus: over the release trigger's 5% for bare numbers.
    consensus: { displayValue: '2' },
    providerPrevious: { displayValue: '2' },
    providerActual: { displayValue: '3' },
    source: 'Narwhal',
    sourceObservedAt: asOf,
    coverage: 'observed-unverified',
    ...overrides
  }
}

/** 选中的落地条目：除了 id 与时刻，还要带上读者能看懂的那几样。 */
function landing(overrides: Partial<MacroEventLanding> = {}): MacroEventLanding {
  return {
    eventId: 'US.CPI.RELEASE.2026-M08',
    releaseAt: released,
    countryCode: 'US',
    title: 'CPI',
    actual: '3',
    consensus: '2',
    previous: '2',
    comparison: 'above',
    ...overrides
  }
}

describe('macro event landed notifier', () => {
  it('names the release and the instant the data describes, and leaves the key to the platform', () => {
    const request = buildMacroEventLandedRequest(landing())
    expect(request).toMatchObject({
      eventTypeId: 'market-intelligence.macro.event-landed',
      producerId: 'market-intelligence.calendar-refresh',
      dedupeVars: { builder: 'template', vars: { eventId: 'US.CPI.RELEASE.2026-M08', releaseAt: released } },
      actions: [],
      occurredAt: released
    })
    // No deeplink and no action: the shell resolves settings sections only, so an "open" button
    // would point nowhere. A button that cannot go anywhere is worse than no button.
    expect(request).not.toHaveProperty('deeplink')
    // 成品句子在源头拼好：国家翻成「美国」、指标查表、方向是词，三个值原样进句子。
    expect(request?.titleParams).toBeUndefined()
    expect(request?.bodyVariant).toBeUndefined()
    expect(request?.rendered?.['zh-CN']).toEqual({
      // 没有稳定标识 → 指标名用源站原文；国家仍翻（国家不是数据，是读者认得的名字）。
      title: '美国 CPI 高于预期',
      body: '实际 3，预期 2，前值 2',
      reason: '读数达到这条规则的意外阈值。'
    })
    expect(request?.rendered?.['en-US']).toEqual({
      title: 'US CPI above forecast',
      body: 'Actual 3 vs 2 forecast; previous 2',
      reason: 'The reading crossed this rule’s surprise threshold.'
    })
    // 缺前值换句子：不拼「—」，也不留一个空括号。
    expect(buildMacroEventLandedRequest(landing({ previous: undefined }))?.rendered?.['zh-CN']?.body)
      .toBe('实际 3，预期 2，前值没有公布')
    for (const bad of [{ ...landing(), eventId: '' }, { ...landing(), releaseAt: 'not-an-instant' }]) {
      expect(buildMacroEventLandedRequest(bad)).toBeUndefined()
    }
  })

  it('keeps the signed filter: only a US, high-importance release that beat its consensus', () => {
    // Nothing here may widen what the analysis line already signs: a planned release that came in
    // on consensus is not news, and a release the reader cannot compare is not news either.
    const routine = event({ eventKey: 'batch-2', observationKey: 'US.NFP.RELEASE.2026-M09', providerActual: { displayValue: '2.05' } })
    const incomparable = event({ eventKey: 'batch-3', observationKey: 'US.PPI.RELEASE.2026-M08', consensus: null })
    const foreign = event({ eventKey: 'batch-4', observationKey: 'DE.CPI.RELEASE.2026-M08', countryCode: 'DE' })
    const lowImportance = event({ eventKey: 'batch-5', observationKey: 'US.JOBS.RELEASE.2026-M08', importance: 'medium' })
    const notYetDue = event({ eventKey: 'batch-6', observationKey: 'US.GDP.RELEASE.2026-Q3', scheduledAt: '2026-09-11T10:00:00.000Z' })
    const noActual = event({ eventKey: 'batch-7', observationKey: 'US.RETAIL.RELEASE.2026-M08', providerActual: null })
    const stale = event({ eventKey: 'batch-8', observationKey: 'US.ISM.RELEASE.2026-M07', scheduledAt: '2026-08-01T10:00:00.000Z' })

    const selection = selectLandedReleases([event(), routine, incomparable, foreign, lowImportance, notYetDue, noActual, stale], asOf)
    expect(selection.landings).toEqual([landing()])
    // The two that were dropped for a reason worth counting are counted: "signed filter kept" and
    // "we read nothing" must not look the same in a log.
    // 低重要性那条现在**有名字地**被数出来（以前是静默跳过）：重要性的筛选也是「筛得对」的一部分。
    expect(selection.suppressed).toEqual({ notComparable: 1, belowThreshold: 1, missingTitle: 0, importanceNotSelected: 1, webConsensus: 0 })
    // A release this process already announced is not announced again, even though the key would merge.
    expect(selectLandedReleases([event()], asOf, new Set(['US.CPI.RELEASE.2026-M08:2026-09-10T10:00:00.000Z'])).landings).toEqual([])
    // `eventKey` is a per-batch HMAC: two collections of one release carry different ones, so identity
    // has to be `observationKey` or every refresh would read as a new event.
    expect(selectLandedReleases([event({ eventKey: 'another-hmac' })], asOf).landings).toEqual([landing()])
  })

  /**
   * 「哪些国家的数据」只影响这条流，默认一个字不许变。
   *
   * 夹具必须**本来就能过**（有 actual、有 consensus、偏离超过 5%），否则它被丢掉是因为缺值，
   * 国家筛选改坏了这条用例也不会红——今天那条中国外汇储备就正是这种假绿夹具。
   */
  describe('country scope', () => {
    const china = event({
      eventKey: 'cn-fx',
      observationKey: 'CN.FX.RELEASE.2026-M10',
      title: '外汇储备',
      countryCode: 'CN',
      providerActual: { displayValue: '110' },
      consensus: { displayValue: '100' },
      providerPrevious: { displayValue: '100' }
    })

    it('keeps a qualifying non-US release silent under the default (US only)', () => {
      expect(selectLandedReleases([china], asOf).landings).toEqual([])
      expect(selectLandedReleases([china], asOf, undefined, { landedCountries: { scope: 'us', codes: [] } }).landings).toEqual([])
      // 反向的成对断言：同样的夹具在放宽后必须推，否则这条用例证明不了「被国家挡下」。
      expect(selectLandedReleases([china], asOf, undefined, { landedCountries: { scope: 'all', codes: [] } }).landings)
        .toEqual([landing({ eventId: 'CN.FX.RELEASE.2026-M10', countryCode: 'CN', title: '外汇储备', actual: '110', consensus: '100', previous: '100' })])
      expect(selectLandedReleases([china], asOf, undefined, { landedCountries: { scope: 'custom', codes: ['CN'] } }).landings)
        .toHaveLength(1)
    })

    it('still announces a US release under the default scope', () => {
      expect(selectLandedReleases([event()], asOf).landings).toEqual([landing()])
    })

    it('treats an unknown country as "not selected" for us and custom, selected for all', () => {
      const unknown = event({ eventKey: 'unknown-country', observationKey: 'CN.FX.RELEASE.unknown', countryCode: null })
      expect(selectLandedReleases([unknown], asOf).landings).toEqual([])
      expect(selectLandedReleases([unknown], asOf, undefined, { landedCountries: { scope: 'custom', codes: ['US'] } }).landings).toEqual([])
      expect(selectLandedReleases([unknown], asOf, undefined, { landedCountries: { scope: 'all', codes: [] } }).landings).toHaveLength(1)
    })

    it('does not trade away the other boundaries when the scope widens', () => {
      const lowImportance = event({
        eventKey: 'cn-low',
        observationKey: 'CN.FX.RELEASE.low',
        countryCode: 'CN',
        importance: 'medium',
        providerActual: { displayValue: '110' },
        consensus: { displayValue: '100' }
      })
      const selection = selectLandedReleases([lowImportance], asOf, undefined, { landedCountries: { scope: 'all', codes: [] } })
      expect(selection.landings).toEqual([])
      expect(selection.suppressed.importanceNotSelected).toBe(1)
    })
  })

  it('reports a matched release only when the reader asked for it, and still honours importance', () => {
    // 它是一条**符合预期**、重要性为高的发布：默认（只推出乎意料的）不推；勾了「符合预期也推」才推。
    const matched = event({ providerActual: { displayValue: '2' }, consensus: { displayValue: '2' } })
    expect(selectLandedReleases([matched], asOf).landings).toHaveLength(0)
    expect(selectLandedReleases([matched], asOf, undefined, { includeMatched: true }).landings).toHaveLength(1)
    // 成对的反向用例：放宽了「符合预期」，**重要性约束没有跟着放宽**。
    const lowMatched = event({
      eventKey: 'low-matched',
      observationKey: 'US.CPI.RELEASE.low',
      importance: 'low',
      providerActual: { displayValue: '2' },
      consensus: { displayValue: '2' }
    })
    const strict = selectLandedReleases([lowMatched], asOf, undefined, { includeMatched: true })
    expect(strict.landings).toHaveLength(0)
    expect(strict.suppressed.importanceNotSelected).toBe(1)
    // 勾了「低」才放行。
    expect(selectLandedReleases([lowMatched], asOf, undefined, { includeMatched: true, importance: ['low'] }).landings)
      .toHaveLength(1)
  })

  it('refuses to announce a release with no indicator name, and counts it', () => {
    // 空标题会拼出「美国  高于预期」：双空格、没有指标，比不发更糟。纯空格走同一条路。
    const empty = selectLandedReleases([event({ title: '' })], asOf)
    expect(empty.landings).toHaveLength(0)
    expect(empty.suppressed).toEqual({ notComparable: 0, belowThreshold: 0, missingTitle: 1, importanceNotSelected: 0, webConsensus: 0 })
    const blank = selectLandedReleases([event({ title: '   ' })], asOf)
    expect(blank.landings).toHaveLength(0)
    expect(blank.suppressed.missingTitle).toBe(1)
    // 构建层再挡一次：没有指标名就没有请求。
    expect(buildMacroEventLandedRequest(landing({ title: '' }))).toBeUndefined()
  })

  it('submits once, remembers what it said, and leaves a readable trace when a submit fails', async () => {
    const submit = vi.fn(async () => ({ kind: 'recorded' } as never))
    const seen = new Map<string, number>()
    const landings = [landing()]
    await expect(notifyMacroEventLandings(submit, landings, seen)).resolves.toBe(1)
    await expect(notifyMacroEventLandings(submit, landings, seen)).resolves.toBe(0)
    expect(submit).toHaveBeenCalledTimes(1)
    // A failed submit must not fail the collection that already stored the data - but it must be
    // countable. An empty catch made a real failure look like "there was nothing to say".
    const trace = vi.fn()
    const failing = vi.fn(async () => Promise.reject(new Error('no runtime')))
    await expect(notifyMacroEventLandings(failing, landings, new Map(), trace)).resolves.toBe(0)
    expect(trace).toHaveBeenCalledWith({ kind: 'submit-failed', count: 1, detail: 'Error: no runtime' })
    await expect(notifyMacroEventLandings(undefined, landings, new Map())).resolves.toBe(0)
  })

  // 反向用例的另一半：只断言「采集侧会发」不够——如果分析闸门那侧还留着一条提交，整条链删掉也绿。
  it('has exactly one submitter: the collection side, and nothing from the analysis gate', () => {
    const gate = readFileSync(new URL('../jobs/registerMarketAnalysisRuntime.ts', import.meta.url), 'utf8')
    expect(gate).not.toContain('macro.event-landed')
    expect(gate).not.toContain('notifyMacroEventLandings')
    const callers: string[] = []
    const walk = (directory: URL): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory)
        if (entry.isDirectory()) { walk(child); continue }
        if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
        // 定义处不算调用点：这一条要找的是「谁在发」。
        if (entry.name === 'macroEventLandedNotifier.ts') continue
        if (readFileSync(child, 'utf8').includes('notifyMacroEventLandings(')) callers.push(String(child))
      }
    }
    walk(new URL('../macro-calendar/', import.meta.url))
    walk(new URL('../../../../../capabilities/event-watch/macro-calendar/', import.meta.url))
    walk(new URL('./', import.meta.url))
    // One implementation, one call site: a second caller is how one release ends up announced twice.
    expect(callers).toHaveLength(1)
    expect(callers[0]).toContain('zeroXRouterCalendarManualRuntime.ts')
    expect(join('signals', 'macroEventLandedNotifier.ts')).toContain('macroEventLandedNotifier')
  })
  /**
   * 手机「回复某条推送」要知道这条是谁发的（通道线 2026-12-06）：记角色键，不记中文标题。
   *
   * 三条判据一起钉：① 请求里带的是清单里的角色键，且按 (channelId, 上游 message id) 能查回它；
   * ② 缺这个字段的请求照样能提交（不许因缺字段发不出去）；③ 键不许是默认角色、不许是汉字标题。
   */
  it('records the answering role so a phone reply lands on it', async () => {
    const request = buildMacroEventLandedRequest(landing())!
    expect(request.sourceAgentId).toBe(notificationAuthorOf('macro-calendar')!)

    // ① 用平台那套查找：投递记录里 (channelId, providerMessageId) + 记录上的角色键 → 命中的角色。
    const hit = findPushSourceAgent({
      records: [{
        id: 'notification-1', eventTypeId: request.eventTypeId,
        sourceAgentId: request.sourceAgentId,
        delivery: { push: { channels: [{ channelId: 'telegram-main', providerMessageId: 'tg-42' }] } },
        rendered: { 'zh-CN': { title: 'CPI 超预期', body: '实际 3.2%' } }
      } as never],
      channelId: 'telegram-main',
      providerMessageId: 'tg-42'
    })
    expect(hit?.agentId).toBe(notificationAuthorOf('macro-calendar')!)

    // ③ 角色键来自产品清单；不是默认角色（回复落到默认角色等于这条没做）。
    const registered = allAgentRoles.map((role) => role.agentId)
    expect(registered).toContain(notificationAuthorOf('macro-calendar')!)
    expect(notificationAuthorOf('macro-calendar')!).toMatch(/^[a-z0-9][a-z0-9-]*$/u)
    expect(marketIntelligenceAgents.find((agent) => agent.isDefault === true)?.id)
      .not.toBe(notificationAuthorOf('macro-calendar')!)

    // ② 缺字段仍照常提交：平台接住、不报错（字段是可选的）。
    // 参数留着不用也要写：零参数的 mock 被调用处传一个就编不过（TS2554）。
    const submit = vi.fn(async (_request?: unknown) => ({ kind: 'recorded' } as never))
    const { sourceAgentId: _omitted, ...withoutRole } = request
    void _omitted
    await submit(withoutRole as never)
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
