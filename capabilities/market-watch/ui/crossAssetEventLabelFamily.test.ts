import { describe, expect, it } from 'vitest'

import { crossAssetEventLines, type CrossAssetEventLineSource } from '@capabilities/market-watch/ui'

/**
 * 事件名字带：同一分钟、同一发布族的多个测度只出一个族名（用户 2026-12-04：「这种事件太多的，
 * 只显示一个，像一级指标合并成非农、cpi这种就好了，都合并了」）。
 *
 * 用例守五件事，每一件都对应一种会让读者读错的做法：
 *
 * 1. **同族合并成一个名字**，并且**不带计数**——「（9）」正是用户点名要去掉的东西；
 * 2. **单条不贴族名**：PPI 今天只有一条进带，改名会让读者以为换了指标；
 * 3. **跨族各出一个名字**：同一分钟跨两族时只留一个，等于把一颗真发布从带上抹掉；
 * 4. **身份不动**：`events` 的条数、`sources` 的合计、`identityUnconfirmed` 与合并前逐字相同；
 * 5. **读屏名还能知道盖住了哪几条**：合并后那几条在带上没有入口，名字必须列出来（列名字、不列数字）。
 */
const MINUTE = Date.parse('2026-12-04T13:30:00.000Z')
const WINDOW = { fromMs: MINUTE - 3_600_000, toMs: MINUTE + 3_600_000 }

const familyNames = Object.freeze({
  'us-employment-situation': '就业形势',
  'us-cpi': 'CPI',
  'us-pce': 'PCE',
  'us-gdp': 'GDP',
  'us-durable-goods': '耐用品订单',
  'us-fomc-decision': '美联储议息'
})

function source(input: Readonly<{
  eventKey: string
  title: string
  eventNameKey?: string
  titleKey?: string
  atMs?: number
  source?: 'official' | 'market'
}>): CrossAssetEventLineSource {
  return {
    eventKey: input.eventKey,
    titleKey: input.titleKey ?? input.eventNameKey ?? input.eventKey,
    ...(input.eventNameKey === undefined ? {} : { eventNameKey: input.eventNameKey }),
    title: input.title,
    countryCode: 'US',
    importance: 'high',
    eventType: 'economic-indicator',
    lifecycleState: 'released',
    atMs: input.atMs ?? MINUTE,
    source: input.source ?? 'market'
  }
}

/** 2026-12-04 13:30Z 那一分钟的就业报告：10 条 high 测度（产品 §6 第 1 条的输入）。 */
const employmentMeasures: readonly CrossAssetEventLineSource[] = [
  source({ eventKey: 'e1', eventNameKey: 'US.NONFARM.SA.CHANGE', title: '新增就业' }),
  source({ eventKey: 'e2', eventNameKey: 'US.UNEMPLOYMENT.SA.RATE', title: '失业率' }),
  source({ eventKey: 'e3', eventNameKey: 'US.UNEMPLOYMENT_U6.SA.RATE', title: 'U6 失业率' }),
  source({ eventKey: 'e4', eventNameKey: 'US.AHE.SA.MOM', title: '平均时薪（月率）' }),
  source({ eventKey: 'e5', eventNameKey: 'US.AHE.NSA.YOY', title: '平均时薪 年率' }),
  source({ eventKey: 'e6', eventNameKey: 'US.AVERAGE_WEEKLY_HOURS.SA.LEVEL', title: '周工时' }),
  source({ eventKey: 'e7', eventNameKey: 'US.PARTICIPATION_RATE.SA.RATE', title: '参与率' }),
  source({ eventKey: 'e8', eventNameKey: 'US.PRIVATE_PAYROLLS.SA.CHANGE', title: '私营就业' }),
  source({ eventKey: 'e9', eventNameKey: 'US.MANUFACTURING_PAYROLLS.SA.CHANGE', title: '制造业就业' }),
  source({ eventKey: 'e10', eventNameKey: 'US.GOVERNMENT_PAYROLLS.SA.CHANGE', title: '政府就业' })
]

function linesOf(events: readonly CrossAssetEventLineSource[], options: Readonly<{ separator?: string; names?: Record<string, string> }> = {}) {
  return crossAssetEventLines({ events, ...WINDOW, familyNames: options.names ?? familyNames, separator: options.separator })
}

describe('同一发布族在同一分钟只出一个名字', () => {
  it('collapses the whole employment report to one family name, without any count', () => {
    const { lines } = linesOf(employmentMeasures)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.label).toBe('就业形势')
    // 计数一处不留——用户点名的就是那个「（9）」。
    expect(lines[0]!.label).not.toMatch(/[（(]\d+[)）]/u)
  })

  it('keeps every measure in the line, and lists them for the screen reader', () => {
    const { lines } = linesOf(employmentMeasures)
    // 身份不动：10 条测度仍是 10 条事件。
    expect(lines[0]!.events).toHaveLength(10)
    // 合并后那 9 条在带上没有入口，名字必须还能说出盖住了哪些（列名字、不列数字）。
    expect(lines[0]!.memberTitles).toHaveLength(10)
    expect(lines[0]!.memberTitles).toContain('失业率')
    expect(lines[0]!.memberTitles).toContain('平均时薪（月率）')
    expect(lines[0]!.memberTitles.join('、')).not.toMatch(/[（(]\d+[)）]/u)
  })

  it('does not rename a family that has only one measure in this minute', () => {
    // 关键：用**族内成员**单独出现（CPI 只有月率这一条进带）。若写成 PPI 这种根本不在族表里的码，
    // 「>=2 才合并」这条守卫就是假的——把条件改成 >=1 也照样绿。
    const single = linesOf([source({ eventKey: 'c1', eventNameKey: 'US.CPI.SA.MOM', title: 'CPI 月率' })])
    expect(single.lines[0]!.label).toBe('CPI 月率')
    expect(single.lines[0]!.memberTitles).toEqual(['CPI 月率'])

    // 不在族表里的码更不该被改名（PPI 今天只有一条进带，产品 §2.2）。
    const outside = linesOf([source({ eventKey: 'p1', eventNameKey: 'US.PPI.NSA.YOY', title: 'PPI 年率' })])
    expect(outside.lines[0]!.label).toBe('PPI 年率')
  })

  it('gives two families two names when both are dense enough to merge', () => {
    // 2026-11-25 13:30Z 真实形态：PCE 族 10 行 + GDP 族 2 行。两族都 >=2，就必须出**两个**名字——
    // 「只留最重要的那一个」是产品明确否掉的（会抹掉一整个族）。
    const pce = [
      source({ eventKey: 'p1', eventNameKey: 'US.CORE_PCE.SA.YOY', title: '核心 PCE 年率（季调）' }),
      source({ eventKey: 'p2', eventNameKey: 'US.CORE_PCE.SA.MOM', title: '核心 PCE 月率' }),
      source({ eventKey: 'p3', eventNameKey: 'US.PCE.SA.YOY', title: 'PCE 年率（季调）' }),
      source({ eventKey: 'p4', eventNameKey: 'US.PERSONAL_INCOME.SA.MOM', title: '个人收入' })
    ]
    const gdp = [
      source({ eventKey: 'g1', eventNameKey: 'US.GDP.SA.ANNUALIZED_QOQ', title: 'GDP 年化季率' }),
      source({ eventKey: 'g2', eventNameKey: 'US.REAL_GDP.NONE.ANNUALIZED_QOQ', title: 'GDP 年化季率（老码）' })
    ]
    const { lines } = linesOf([...pce, ...gdp])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.label).toBe('GDP、PCE')
    // 两族各自只出现一次，谁都没被另一个吞掉。
    expect(lines[0]!.label.match(/PCE/gu)).toHaveLength(1)
    expect(lines[0]!.label.match(/GDP/gu)).toHaveLength(1)
    expect(lines[0]!.events).toHaveLength(6)
  })

  it('gives each family its own name when one minute spans two families', () => {
    // 2026-12-10 13:30Z：CPI 4 条 + 初请 1 条 → 两个名字，不是一个。
    const cpi = [
      source({ eventKey: 'c1', eventNameKey: 'US.CPI.NSA.YOY', title: 'CPI 年率' }),
      source({ eventKey: 'c2', eventNameKey: 'US.CPI.SA.MOM', title: 'CPI 月率' }),
      source({ eventKey: 'c3', eventNameKey: 'US.CORE_CPI.NSA.YOY', title: '核心 CPI 年率' }),
      source({ eventKey: 'c4', eventNameKey: 'US.CORE_CPI.SA.MOM', title: '核心 CPI 月率' })
    ]
    const claims = [source({ eventKey: 'j1', eventNameKey: 'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT', title: '初请失业金' })]
    const { lines } = linesOf([...cpi, ...claims])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.label).toContain('CPI')
    // 初请今天没有族名（单测度族不给名字），仍是它自己的名字，并且与族名并列出现。
    expect(lines[0]!.label).toContain('初请失业金')
    expect(lines[0]!.events).toHaveLength(5)
  })

  it('keeps the official release rows as separate events but one family name', () => {
    // 官方那三行是三条不同的发布（身份口径刻意分开）：带上合并成一个族名。
    const official = [
      source({ eventKey: 'o1', titleKey: 'nonfarm-payrolls', title: '新增非农就业人数', source: 'official' }),
      source({ eventKey: 'o2', titleKey: 'unemployment', title: '失业率', source: 'official' }),
      source({ eventKey: 'o3', titleKey: 'average-hourly-earnings', title: '平均时薪', source: 'official' })
    ]
    const { lines } = linesOf(official)
    expect(lines[0]!.label).toBe('就业形势')
    // 身份不变：三条官方发布仍是三条事件。
    expect(lines[0]!.events).toHaveLength(3)
    expect(lines[0]!.sources).toBe(3)
  })

  it('leaves sources and the unconfirmed trace exactly as they were', () => {
    const market = employmentMeasures.slice(0, 9)
    const official = [source({ eventKey: 'o1', titleKey: 'nonfarm-payrolls', title: '新增非农就业人数', source: 'official' })]
    const { lines } = linesOf([...market, ...official])
    // 9 条 provider + 1 条官方（未认成同一件事）→ 10 条事件、sources 10、留痕仍在。
    expect(lines[0]!.events).toHaveLength(10)
    expect(lines[0]!.sources).toBe(10)
    expect(lines[0]!.identityUnconfirmed).toBe(true)
  })

  it('uses the caller separator, so the English band never gets a Chinese comma', () => {
    // 英文界面出现过「A、B」——分隔符要由文案给，不许写死顿号。
    const two = [
      source({ eventKey: 'a', eventNameKey: 'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT', title: 'Jobless claims' }),
      source({ eventKey: 'b', eventNameKey: 'US.PPI.NSA.YOY', title: 'PPI' })
    ]
    expect(linesOf(two, { separator: ', ' }).lines[0]!.label).toBe('Jobless claims, PPI')
    expect(linesOf(two, { separator: '、' }).lines[0]!.label).toBe('Jobless claims、PPI')
    expect(linesOf(two, { separator: ', ' }).lines[0]!.label).not.toContain('、')
  })

  it('falls back to the individual names when the caller gave no family names', () => {
    // 没有族名文案就不合并：宁可多一个名字，也不许在屏幕上露出组 id。
    const { lines } = linesOf(employmentMeasures, { names: {} })
    expect(lines[0]!.label).not.toContain('us-employment-situation')
    expect(lines[0]!.label).toContain('失业率')
  })
})
