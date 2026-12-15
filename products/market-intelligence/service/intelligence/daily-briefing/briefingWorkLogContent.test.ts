import { describe, expect, it } from 'vitest'

import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { briefingWorkLogContent } from './briefingWorkLogContent'

/**
 * 殿上那一行要显示的**对象与摘要**：日期/窗口/期号是参数，条数与块数是从这一期文档算出来的计数。
 *
 * 判据（Chief 2026-12-11）：
 * - 标题参数里没有句子（只有日期/窗口/期号与两个条数）；
 * - 摘要存计数，不存拼好的话（重生成时它跟着文档变，句子不会）；
 * - 老版次没有 `periodId` / `windowHours` 时走既有回退，不写 `undefined` 进去。
 */
const document = (overrides: Readonly<{
  periodId?: string
  windowHours?: number
  newsItems?: number
  macroItems?: number
  readings?: readonly Readonly<{ id: string; state: string }>[]
  funds?: readonly Readonly<{ id: string; state: string }>[]
  conclusion?: boolean
  next?: number
}> = {}): DailyBriefingDocument => {
  const newsItems = overrides.newsItems ?? 4
  const macroItems = overrides.macroItems ?? 2
  const readings = overrides.readings ?? [
    { id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'available' },
    { id: 'capital', state: 'available' }, { id: 'calendar', state: 'available' }
  ]
  const funds = overrides.funds ?? [
    { id: 'funding-btc', state: 'available' }, { id: 'funding-eth', state: 'available' }, { id: 'stablecoin', state: 'available' }
  ]
  const hasConclusion = overrides.conclusion ?? true
  const nextItems = overrides.next ?? 3
  return {
    schemaVersion: 20,
    policyVersion: 'daily-briefing.v28',
    edition: {
      date: '2026-12-11', locale: 'zh-CN', generatedAt: '2026-12-11T00:30:00.000Z',
      windowStart: '2026-12-10T00:30:00.000Z', windowEnd: '2026-12-11T00:30:00.000Z', timeZone: 'Asia/Shanghai',
      ...(overrides.periodId === undefined ? {} : { periodId: overrides.periodId }),
      ...(overrides.windowHours === undefined ? {} : { windowHours: overrides.windowHours })
    },
    status: { readings, readingsAvailable: readings.filter((row) => row.state === 'available').length, readingsTotal: readings.length },
    lede: { source: 'template', text: '今日要点。', generatedAt: '2026-12-11T00:30:00.000Z' },
    news: {
      items: Array.from({ length: newsItems }, (_, index) => ({ itemId: `i-${index}`, title: `t-${index}`, sourceName: 's', publishedAt: '2026-12-10T00:00:00.000Z', polarity: 'bearish', strength: 3, symbols: [] })),
      macro: Array.from({ length: macroItems }, (_, index) => ({ eventKey: `e-${index}`, title: `m-${index}`, scheduledAt: '2026-12-10T00:00:00.000Z', surprise: {} })),
      notes: {}
    },
    data: {
      market: [],
      funds,
      sentiment: { fearGreed: null, news: { state: 'empty' } }
    },
    conclusion: hasConclusion
      ? { summary: '结论正文', direction: 'bearish', conditions: [{ text: '条件' }], counterEvidence: [{ text: '反证' }] } as never
      : null,
    next: { items: Array.from({ length: nextItems }, (_, index) => ({ title: `n-${index}` })) as never },
    citations: [],
    provenance: { summaryId: null, readAt: '2026-12-11T00:30:00.000Z' }
  } as unknown as DailyBriefingDocument
}

describe('殿上那一行的对象与摘要（W4）', () => {
  it('标题参数：日期 + 窗口 + 期号 + 两个条数，一个句子都没有', () => {
    const content = briefingWorkLogContent(document({ periodId: 'period_18ce', windowHours: 24 }))
    expect(content.titleParams).toEqual({
      object: '2026-12-11 版 · 24 小时窗口',
      editionDate: '2026-12-11', windowHours: 24, periodId: 'period_18ce', newsItems: 4, macroItems: 2
    })
    // 除 `object` 外（它的词来自文案表、按这一期语言拼），参数里不许出现中文句子：
    // 「日期/期号/条数」这些是数据，混进中文就成了第二份文案。
    for (const [key, value] of Object.entries(content.titleParams)) {
      if (key !== 'object' && typeof value === 'string') expect(value).not.toMatch(/[\u4e00-\u9fa5]/u)
    }
  })

  it('摘要存计数：条数、六块中有内容、读数读不到/未配置、资金组有值行', () => {
    const content = briefingWorkLogContent(document({
      readings: [
        { id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'unavailable' },
        { id: 'capital', state: 'source-disabled' }, { id: 'calendar', state: 'available' }
      ],
      funds: [{ id: 'funding-btc', state: 'available' }, { id: 'funding-eth', state: 'stale' }, { id: 'stablecoin', state: 'unavailable' }]
    }))
    expect(content.payload.summary).toEqual({
      newsItems: 4, macroItems: 2, blocksWithContent: 6, readingsUnavailable: 1, readingsDisabled: 1, fundsRowsWithValue: 1
    })
    // 殿上抽屉读的是 `detail_ref_json`：同一份计数，别在别处再算一遍。
    expect(content.detailRef).toEqual(content.payload.summary)
  })

  it('「读不到」与「没配」分开计数，资金三行不全时块数照旧是 6（块数不等于齐）', () => {
    const content = briefingWorkLogContent(document({
      funds: [{ id: 'funding-btc', state: 'available' }, { id: 'funding-eth', state: 'unavailable' }, { id: 'stablecoin', state: 'unavailable' }],
      readings: [{ id: 'fear-greed', state: 'available' }, { id: 'funding', state: 'available' }, { id: 'capital', state: 'available' }, { id: 'calendar', state: 'source-disabled' }]
    }))
    expect(content.payload.summary.readingsUnavailable).toBe(0)
    expect(content.payload.summary.readingsDisabled).toBe(1)
    expect(content.payload.summary.fundsRowsWithValue).toBe(1)
    expect(content.payload.summary.blocksWithContent).toBe(6)
  })

  it('英文期次的对象是英文，不许出中文（同一份代码，两种语言）', () => {
    const en = briefingWorkLogContent({
      ...document({ periodId: 'default', windowHours: 24 }),
      edition: { ...document({ periodId: 'default', windowHours: 24 }).edition, locale: 'en-US' }
    })
    expect(String(en.titleParams.object)).toBe('2026-12-11 edition · 24h window')
    expect(String(en.titleParams.object)).not.toMatch(/[\u4e00-\u9fa5]/u)
  })

  it('老版次没有 periodId / windowHours：走既有回退（default / 生成策略默认 24），不写 undefined', () => {
    const content = briefingWorkLogContent(document())
    expect(content.titleParams.periodId).toBe('default')
    expect(content.titleParams.windowHours).toBe(24)
    expect(JSON.stringify(content.titleParams)).not.toContain('undefined')
  })

  it('真的空期：没有事件、没有要闻、没有结论时，块数掉下来而不是写 6', () => {
    const content = briefingWorkLogContent(document({ newsItems: 0, macroItems: 0, conclusion: false, next: 0 }))
    // 只剩「数据」一块（资金组有钱在）：块数从 6 掉下来，说明它数的是「有内容」，不是「应有几块」。
    expect(content.payload.summary.blocksWithContent).toBe(1)
  })
})
