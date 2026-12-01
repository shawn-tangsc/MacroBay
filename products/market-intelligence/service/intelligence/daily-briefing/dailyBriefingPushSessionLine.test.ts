import { describe, expect, it } from 'vitest'

import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { dailyBriefingToMarkdown } from '../../../contracts/dailyBriefingMarkdown'
import { briefingSessionLine } from '../../../contracts/dailyBriefingSession'
import { productText } from '../../../desktop/shared/i18n/productText'
import { buildBriefingNoticeRequest } from './dailyBriefingNotifier'

/**
 * 页头那句「今天开不开市」有**三个出口**：海报（导出图）、复制文本、推送正文。
 *
 * 同一个日报从三个出口出去，读者看到的必须是同一句；各拼一套的后果是「图上有、文字没有」——
 * 2026-11-28 就出过这一版：海报有了，复制文本和推送都没有。
 *
 * 所以这条用例钉的不是「推送里有这句」，而是「推送里那一行与复制文本里那一行**逐字相同**」，
 * 同一份文档、同一天。句子只许来自 `briefingSessionLine` + 那一张文案表；谁另写一句，
 * 这里就红。
 */

const labels = productText['zh-CN'].pages.intelligence.portal.dashboard.dailyBriefing

const NOW = '2026-11-27T23:30:00.000Z'
const DATE = '2026-11-27'

/** 只装 Markdown 与推送都真正读到的那些字段：多给一个和少给一个都会让断言失去意义。 */
const document = (overrides: Partial<DailyBriefingDocument> = {}): DailyBriefingDocument => ({
  schemaVersion: 18,
  policyVersion: 'daily-briefing.v26',
  edition: {
    date: DATE, locale: 'zh-CN', generatedAt: '2026-11-27T23:30:00.000Z',
    windowStart: '2026-11-26T23:30:00.000Z', windowEnd: '2026-11-27T23:30:00.000Z', timeZone: 'Asia/Shanghai'
  },
  status: {
    readings: [
      { id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'available' },
      { id: 'capital', state: 'available' }, { id: 'calendar', state: 'available' }
    ],
    readingsAvailable: 4, readingsTotal: 4
  },
  lede: { source: 'template', text: '感恩节后成交偏薄。', generatedAt: '2026-11-27T23:30:00.000Z' },
  news: { items: [], macro: [], notes: {} },
  data: {
    market: [{
      id: 'btc', labelKey: 'dailyBriefing.row.btc', importance: { tier: 'must', source: 'rule', reasonCode: 'largest-move' },
      state: 'available', value: { number: -1.1, format: 'percent' }, change: null,
      window: '24h', observedAt: '2026-11-27T23:25:00.000Z'
    }],
    funds: [{
      id: 'etf-btc', group: 'funds', labelKey: 'dailyBriefing.row.etfBtc',
      importance: { tier: 'support', source: 'rule', reasonCode: 'gap' },
      state: 'unavailable', value: null, change: null, window: 'trading-day',
      observedAt: null, reason: 'etf-unavailable'
    }],
    sentiment: { fearGreed: null, news: { state: 'empty' } }
  },
  conclusion: null,
  next: { items: [] },
  citations: [],
  provenance: { summaryId: null, readAt: '2026-11-27T23:30:00.000Z' },
  ...overrides
})

const markdownOptions = {
  labels,
  locale: 'zh-CN' as const,
  direction: (term: string) => term,
  eventTitle: (item: Readonly<{ title: string }>) => item.title,
  formatTime: (value: string) => value.slice(0, 16)
}

function noticeBody(document: DailyBriefingDocument, session: DailyBriefingDocument['session']): string {
  const request = buildBriefingNoticeRequest({
    kind: 'ready', date: document.edition.date, periodId: 'default',
    editionId: `${document.edition.date}:zh-CN:default`, locale: 'zh-CN',
    timeLabel: '07:30', lede: document.lede.text,
    ...(session === undefined ? {} : { session })
  }, NOW)
  return request.rendered?.['zh-CN']?.body ?? ''
}

/** 复制文本里那一行：与 `briefingSessionLine` 同一句，位置上在头部之后、正文之前。 */
function markdownSessionLine(document: DailyBriefingDocument): string {
  const expected = briefingSessionLine(document.session!, labels.session)
  const lines = dailyBriefingToMarkdown(document, markdownOptions).split('\n')
  expect(lines, '复制文本里没有这一句').toContain(expected)
  return expected
}

describe('推送正文里那句开市状态与复制文本逐字相同', () => {
  it('休市：推送那一段与复制文本那一行是同一个字符串，夹在日期句与导读之间', () => {
    const session = { dayType: 'closed' as const, name: 'Thanksgiving Day' }
    const doc = document({ session })
    const line = markdownSessionLine(doc)
    // 只钉性质，不抄文案表：句子怎么组装是契约的事，这里管的是「三个出口同一条字符串」。
    expect(line).toContain('Thanksgiving Day')
    expect(line).toContain(labels.session.cryptoOpen)

    const body = noticeBody(doc, session)
    // 三段、两条空行分隔：日期句 → 这一句 → 导读。位置就是「日期之后、lede 之前」。
    expect(body.split('\n\n')).toEqual([
      body.split('\n\n')[0],
      line,
      '感恩节后成交偏薄。'
    ])
    expect(body.split('\n\n')[0]).toContain('这一期已经生成')
    // 逐字，不是「长得像」：复制文本里那一行必须原样出现在正文里。
    expect(body).toContain(`\n\n${line}\n\n`)
  })

  it('半日市：当地收盘时刻一起进推送，同样与复制文本一字不差', () => {
    const session = { dayType: 'early-close' as const, name: 'Day after Thanksgiving', closeLocal: '13:00' }
    const doc = document({ session })
    const line = markdownSessionLine(doc)
    expect(line).toContain('Day after Thanksgiving')
    expect(line).toContain(labels.session.earlyCloseAt.replace('{time}', '13:00'))
    expect(noticeBody(doc, session)).toContain(`\n\n${line}\n\n`)
  })

  it('普通日子不印这一句，也不留空行', () => {
    const doc = document()
    const body = noticeBody(doc, undefined)
    expect(body).not.toContain('休市')
    expect(body.trim()).toBe(body)
    expect(body.split('\n\n')).toHaveLength(2)
  })
})
