import { describe, expect, it } from 'vitest'

import type { MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { calendarNamesFor } from '../../../service/intelligence/macro-calendar/marketCalendarCodeNames'
import { optionsExpirySchedulePolicy } from '../../../service/intelligence/macro-calendar/options-expiry/optionsExpirySchedule'
import { productText } from '../../shared/i18n/productText'
import { formatDashboardNotional } from './dashboardOpenInterestModel'
import { optionsExpiryDayCopy, optionsExpiryEventKey, optionsExpiryTierCopy, optionsExpiryTotalCopy,
  type OptionsExpiryDayCopy } from './optionsExpiryDayCopy'

/**
 * 期权到期那一行的取键与数字：四态各出各的词，`available` 才出两条腿。
 * 金额走 `formatDashboardNotional`，`{calls}`/`{puts}` 是 0–100 的整数、来自同一份快照。
 */
const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
const resolveKey = (key: string): string => {
  const suffix = 'pages.intelligence.portal.calendar.'
  if (!key.startsWith(suffix)) return ''
  let node: unknown = calendarText
  for (const part of key.slice(suffix.length).split('.')) {
    if (node === null || typeof node !== 'object') return ''
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : ''
}
const formatInstant = (instant: string): string => `T(${instant})`
const copy = (entry: Record<string, unknown>) =>
  optionsExpiryDayCopy({ day: '2026-11-13', ...entry } as MarketCalendarOptionsExpiry, resolveKey, formatInstant)

describe('options expiry day copy', () => {
  it('rounds the call/put split to whole percents from the same snapshot', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 1_200_000_000, callShare: 0.5234, putShare: 0.4766 },
      eth: { notionalUsd: 300_000_000, callShare: 0.4, putShare: 0.6 },
      totalNotionalUsd: 1_500_000_000
    })
    expect(result.label).toBe('Deribit 当日合计')
    expect(result.legs).toEqual([
      { symbol: 'BTC', amount: '$1.20B', share: '看涨 52% · 看跌 48%' },
      { symbol: 'ETH', amount: '$300M', share: '看涨 40% · 看跌 60%' }
    ])
    expect(result.helpLines).toEqual([
      calendarText.optionsExpiry.scopeSentence,
      calendarText.optionsExpiry.historyNote,
      '规模按 T(2026-11-12T08:00:00.000Z) 的未平仓合约数计算',
      calendarText.optionsExpiry.caveat
    ])
    // 合计是卡片的：这里连字段都不带出去。
    expect(JSON.stringify(result)).not.toContain('1_500_000_000')
  })

  it('omits the split when this snapshot has no open interest split', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 1_200_000_000 }, eth: { notionalUsd: 300_000_000 },
      totalNotionalUsd: 1_500_000_000
    })
    expect(result.legs?.map((leg) => leg.share)).toEqual([undefined, undefined])
  })

  it('uses one word per state and never swaps them', () => {
    expect(copy({ state: 'not-collected' }).word).toBe('未接入')
    expect(copy({ state: 'unreadable' }).word).toBe('暂时读不到')
    // 缺价那一支的词压在缺的腿上（按资产成立），行尾不再重复。
    expect(copy({ state: 'missing-underlying-price' }).word).toBeUndefined()
    expect(copy({ state: 'missing-underlying-price' }).legs).toEqual([
      { symbol: 'BTC', word: '未提供' },
      { symbol: 'ETH', word: '未提供' }
    ])
    for (const state of ['not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      // 没有数时 ⓘ 里只剩那两句与状态无关的说明，不能把快照/口径当成「有个数」的证据。
      expect(copy({ state }).helpLines, state).toEqual([
        calendarText.optionsExpiry.scopeSentence,
        calendarText.optionsExpiry.historyNote
      ])
    }
  })

  /**
   * 逐腿说清（Chief 2026-11-25 最终）：同一个词一行只说一次，位置由**它的成立方式**决定——
   * 缺价是**按资产**成立的事实，压在缺的那条腿上（PRD 判据 11：BTC 给数、ETH 写未提供）；
   * 读不到 / 还没采是**整块**的状态，压在腿上就是替那个资产断言一个不是它的原因，所以行尾说一次。
   */
  it('puts 未提供 on the leg that lacks a price, and the read-state word at the row', () => {
    const known = { notionalUsd: 1_200_000_000, callShare: 0.5, putShare: 0.5 }
    const btc = { symbol: 'BTC', amount: '$1.20B', share: '看涨 50% · 看跌 50%' }
    const unreadable = copy({ state: 'unreadable', snapshotAt: '2026-11-12T08:00:00.000Z', btc: known })
    expect(unreadable.legs).toEqual([btc])
    expect(unreadable.word).toBe('暂时读不到')
    const missing = copy({ state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z', btc: known })
    expect(missing.legs).toEqual([btc, { symbol: 'ETH', word: '未提供' }])
    expect(missing.word).toBeUndefined()
    const notCollected = copy({ state: 'not-collected', btc: known })
    expect(notCollected.legs).toBeUndefined()
    expect(notCollected.word).toBe('未接入')
    expect(copy({ state: 'unreadable' }).legs).toBeUndefined()
    expect(copy({ state: 'unreadable' }).word).toBe('暂时读不到')
  })

  /**
   * 覆盖范围在**详情**这一侧只出现一次（Chief 2026-11-25 的判据，2026-11-26 定落点）：
   * 交易所名必须留在**可见那一行**——规模只算一家，读者得看得见，不能当成全市场的到期量；
   * 所以标签是「Deribit 当日合计」，一个词同时说清范围与口径，不并排第二个来源位。
   * 范围句（`scopeSentence`）因此只说不含哪些平台、**不再重复交易所名**。
   * 判据：可见标签里恰好一次、ⓘ 里零次、没有独立来源位。
   */
  it('keeps the venue on the visible label and out of the help lines, in every state', () => {
    for (const state of ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      const block = copy({ state })
      expect(block.label, state).toBe(calendarText.optionsExpiry.sizeLabel)
      expect(block.label.split('Deribit').length - 1, state).toBe(1)
      // ⓘ 里一次都不出现：同一块里说两遍就等于两个来源位。
      expect(block.helpLines.join('').split('Deribit').length - 1, state).toBe(0)
      expect(block, state).not.toHaveProperty('venue')
    }
  })

  /** 更早的到期没有规模记录（定稿表 `historyNote`）：进 ⓘ，四个状态都出——与状态无关。 */
  it('carries the history note in every state, inside the help lines', () => {
    for (const state of ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      expect(copy({ state }).helpLines, state).toContain(calendarText.optionsExpiry.historyNote)
    }
  })

  /** 范围句（定稿表 `scopeSentence`）：四个状态都出，且是 ⓘ 里的第一句（正文不再摆它）。 */
  it('carries the scope sentence first in the help lines, in every state', () => {
    for (const state of ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      const lines = copy({ state }).helpLines
      expect(lines[0], state).toBe(calendarText.optionsExpiry.scopeSentence)
      expect(copy({ state }), state).not.toHaveProperty('scope')
      expect(copy({ state }), state).not.toHaveProperty('historyLine')
    }
  })
})

/**
 * 卡片上**合计**那一位（R46 §2②/§3）：一个数（BTC + ETH）或三个「没有数字」的词之一。
 * 与抽屉共用同一份键与同一套词——两个表面各有一块渲染，句子不许各写一份。
 */
const total = (entry: Record<string, unknown>) =>
  optionsExpiryTotalCopy({ day: '2026-11-27', ...entry } as MarketCalendarOptionsExpiry, resolveKey)

describe('options expiry total copy on the card', () => {
  it('prints the two-leg total, the single-venue source and the number’s own caveat', () => {
    const result = total({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 1_200_000_000 }, eth: { notionalUsd: 300_000_000 },
      totalNotionalUsd: 1_500_000_000
    })
    expect(result.value).toBe(formatDashboardNotional(1_500_000_000))
    expect(result.venue).toBe('仅 Deribit')
    // 卡片**不带**规模标签（Chief 2026-11-25）：标签自带 Deribit，与来源位并排就是一行两个 Deribit；
    // 标签是给详情写的（PRD §2③）。这里连字段都不带出去，渲染处想印也没有。
    expect(JSON.stringify(result)).not.toContain(calendarText.optionsExpiry.sizeLabel)
    expect(result.title).toBe(calendarText.optionsExpiry.title.monthly)
    expect(result.help).toBe(calendarText.optionsExpiry.caveat)
  })

  it('never puts one leg where the total belongs: a missing total is 未提供, not a smaller number', () => {
    // 契约保证 `available` 带合计；这里钉的是**万一缺席**时的行为：不拿 BTC 顶合计、不写 0。
    const result = total({ state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z', btc: { notionalUsd: 800_000_000 } })
    expect(result.value).toBe(calendarText.optionsExpiry.notProvided)
    expect(result.value).not.toMatch(/\$/)
  })

  it('names the quarterly expiry differently without inventing a second kind of row', () => {
    expect(total({ day: '2026-12-25', state: 'not-collected' }).title).toBe(calendarText.optionsExpiry.title.quarterly)
    expect(total({ day: '2026-11-27', state: 'not-collected' }).title).toBe(calendarText.optionsExpiry.title.monthly)
  })

  it('uses the same word per state as the drawer, and never a number', () => {
    for (const state of ['not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      // 词只有一个来源：详情那边要么在行尾、要么压在缺的那条腿上（缺价那一支）。
      const day = copy({ state })
      const dayWord = day.word ?? day.legs?.find((leg) => leg.word !== undefined)?.word
      expect(total({ state }).value, state).toBe(dayWord)
      expect(total({ state }).value, state).not.toMatch(/\$/)
    }
  })

  /**
   * 详情那张三档小表（PRD §2⑧，Chief 2026-11-26 定稿）：一行一档、行序 月 → 周 → 日、
   * 只有档位名与这一档的规模；不加表头、不算百分比、**不摆合计**（合计在上面那个数字块里）。
   */
  it('draws the per-period rows in month → week → day order, with no header and no second total', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 6_000_000_000 }, eth: { notionalUsd: 1_600_000_000 }, totalNotionalUsd: 7_600_000_000,
      series: [
        { period: 'day', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 100_000_000 },
        { period: 'month', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 6_500_000_000 },
        { period: 'week', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 1_000_000_000 }
      ]
    })
    expect(result.series).toEqual([
      { tier: 'monthly', label: calendarText.optionsExpiry.cadence.monthly, at: '2026-11-13T08:00:00.000Z', amount: '$6.50B' },
      { tier: 'weekly', label: calendarText.optionsExpiry.cadence.weekly, at: '2026-11-13T08:00:00.000Z', amount: '$1.00B' },
      { tier: 'daily', label: calendarText.optionsExpiry.cadence.daily, at: '2026-11-13T08:00:00.000Z', amount: '$100M' }
    ])
    // 合计只在上面的数字块里出现一次：这张表不许再摆一个总数让读者自己加。
    expect(JSON.stringify(result.series)).not.toContain('$7.60B')
    // 小表里没有占比（占比是两腿那一行的事）。
    expect(JSON.stringify(result.series)).not.toContain('看涨')
  })

  /**
   * **季度这一档唯一的判据**（Chief 2026-11-26）：它夹在月与周之间；`cadence.quarterly` 被删掉、
   * 或 `quarter` 从排序表里拿掉时，**这一条要红**——否则取值失败会把键名直接印到界面上，没人拦。
   */
  it('puts a quarter row between the month row and the week row, and it is the only guard for that label', () => {
    const at = '2026-11-13T08:00:00.000Z'
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 3_200_000_000 }, eth: { notionalUsd: 1_100_000_000 }, totalNotionalUsd: 4_300_000_000,
      series: [
        { period: 'day', scheduledAt: at, state: 'available', notionalUsd: 100_000_000 },
        { period: 'quarter', scheduledAt: at, state: 'available', notionalUsd: 750_000_000 },
        { period: 'month', scheduledAt: at, state: 'available', notionalUsd: 2_500_000_000 },
        { period: 'week', scheduledAt: at, state: 'available', notionalUsd: 1_000_000_000 }
      ]
    })
    expect(result.series?.map((row) => row.tier)).toEqual(['monthly', 'quarterly', 'weekly', 'daily'])
    const quarter = result.series?.[1]
    // 取到的是**文案**，不是键名本身：键被删掉时这里会看到 `cadence.quarterly`。
    expect(quarter?.label).toBe(calendarText.optionsExpiry.cadence.quarterly)
    expect(quarter?.label).not.toContain('cadence.')
    expect(calendarText.optionsExpiry.cadence.quarterly).toBe('季度到期')
  })

  it('orders the rows month → quarter → week → day whatever order the source gives', () => {
    const at = '2026-11-13T08:00:00.000Z'
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 6_000_000_000 }, eth: { notionalUsd: 1_600_000_000 }, totalNotionalUsd: 7_600_000_000,
      series: [
        { period: 'day', scheduledAt: at, state: 'available', notionalUsd: 100_000_000 },
        { period: 'quarter', scheduledAt: at, state: 'available', notionalUsd: 6_500_000_000 },
        { period: 'month', scheduledAt: at, state: 'available', notionalUsd: 4_000_000_000 },
        { period: 'week', scheduledAt: at, state: 'available', notionalUsd: 1_000_000_000 }
      ]
    })
    expect(result.series?.map((row) => row.tier)).toEqual(['monthly', 'quarterly', 'weekly', 'daily'])
    expect(result.series?.[1]?.label).toBe(calendarText.optionsExpiry.cadence.quarterly)
    expect(result.series?.[1]?.label).toContain('季')
  })

  it('labels a period outside the closed set as the other expiry, never printing the source code', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 6_500_000_000 }, eth: { notionalUsd: 100_000_000 }, totalNotionalUsd: 6_600_000_000,
      series: [
        { period: 'month', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 6_500_000_000 },
        { period: 'fortnight', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 100_000_000 }
      ]
    })
    expect(result.series?.map((row) => row.label)).toEqual([
      calendarText.optionsExpiry.cadence.monthly,
      calendarText.optionsExpiry.cadence.other
    ])
    // 源给的档位码只用来判序与做 key，一个字都不给读者看。
    expect(result.series?.map((row) => row.tier)).toEqual(['monthly', 'other'])
    expect(JSON.stringify(result)).not.toContain('fortnight')
  })

  it('says the same word on a tier that has no underlying price, never a smaller number', () => {
    const result = copy({
      state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 6_500_000_000 },
      series: [
        { period: 'month', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'available', notionalUsd: 6_500_000_000 },
        { period: 'week', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'missing-underlying-price' }
      ]
    })
    expect(result.series?.[1]).toEqual({
      tier: 'weekly',
      label: calendarText.optionsExpiry.cadence.weekly,
      at: '2026-11-13T08:00:00.000Z',
      word: calendarText.optionsExpiry.notProvided
    })
    // 合计位说同一个词：那一天没有可信的总数，不拿剩下那一档顶。
    expect(result.word ?? result.legs?.find((leg) => leg.word !== undefined)?.word)
      .toBe(calendarText.optionsExpiry.notProvided)
  })
})

/**
 * 点开某一档（Chief 2026-11-26：用户「也不给我点」）：详情只讲**这一档**——档位名、到期时刻，
 * 以及这一档里 BTC 与 ETH **各自**的规模与看涨看跌；说明句沿用当日那一块那一份，不另写一套口径。
 */
describe('options expiry tier copy', () => {
  const day = copy({
    state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
    btc: { notionalUsd: 6_000_000_000, callShare: 0.5, putShare: 0.5 },
    eth: { notionalUsd: 1_000_000_000, callShare: 0.5, putShare: 0.5 },
    totalNotionalUsd: 7_000_000_000,
    series: [{
      period: 'week', scheduledAt: '2026-12-04T08:00:00.000Z', state: 'available', notionalUsd: 2_000_000_000,
      btc: { notionalUsd: 1_600_000_000, callShare: 0.45, putShare: 0.55 },
      eth: { notionalUsd: 400_000_000, callShare: 0.5, putShare: 0.5 }
    }]
  })

  it('narrows to the clicked tier: its name, its instant, its own two legs', () => {
    const tier = optionsExpiryTierCopy(day, 'weekly', resolveKey, formatInstant)
    expect(tier?.label).toBe(calendarText.optionsExpiry.cadence.weekly)
    expect(tier?.at).toBe('2026-12-04T08:00:00.000Z')
    // 时刻走调用方给的格式化器，不拿原文拼散文。
    expect(tier?.expiresAt).toBe(calendarText.optionsExpiry.expiresAt.replace('{time}', 'T(2026-12-04T08:00:00.000Z)'))
    // 这一档按币种拆开：不是把两币加在一起的那一个数。
    expect(tier?.legs).toEqual([
      { symbol: 'BTC', amount: '$1.60B', share: '看涨 45% · 看跌 55%' },
      { symbol: 'ETH', amount: '$400M', share: '看涨 50% · 看跌 50%' }
    ])
    // 说明句与当日那一块同一份（范围 / 更早没有记录 / 快照 / 单所口径）。
    expect(tier?.helpLines).toEqual(day.helpLines)
  })

  it('has no tier copy for a tier this day does not have', () => {
    expect(optionsExpiryTierCopy(day, 'daily', resolveKey, formatInstant)).toBeUndefined()
  })

  /**
   * 腿缺席有两种原因，界面不许把它们说成同一件事：这一档**真的缺标的价**（→ 未提供），
   * 或者这一份投影**没带上按币种的腿**（旧主进程 / 旧消费端）——后者这一档的规模是有的，
   * 就照出那个数，别把「我们没带到」说成「源没给」（用户 2026-11-26 真机上正好撞到这一种）。
   */
  it('shows the tier figure, not "not provided", when the row carried no split legs', () => {
    // 直接构造**当日那块的文案**（`OptionsExpiryTierCopy` 的入参就是它）：不经过契约条目，
    // 因为这一条钉的是「渲染侧怎么对待没有分币腿的行」，不是「契约允不允许这种形状」。
    const unsplit: OptionsExpiryDayCopy = {
      state: 'available', label: 'Deribit 当日合计', helpLines: [],
      legs: [{ symbol: 'BTC', amount: '$6.00B' }, { symbol: 'ETH', amount: '$1.00B' }],
      series: [{ tier: 'weekly', label: calendarText.optionsExpiry.cadence.weekly,
        at: '2026-12-04T08:00:00.000Z', amount: '$1.88B' }]
    }
    const tier = optionsExpiryTierCopy(unsplit, 'weekly', resolveKey, formatInstant)
    expect(tier?.legs).toEqual([])
    expect(tier?.amount).toBe('$1.88B')
    expect(tier?.word).toBeUndefined()
  })

  it('keeps the word, not a zero, when the tier has no underlying price', () => {
    const missing = copy({
      state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 6_000_000_000 },
      series: [{ period: 'day', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'missing-underlying-price' }]
    })
    const tier = optionsExpiryTierCopy(missing, 'daily', resolveKey, formatInstant)
    expect(tier?.legs).toEqual([])
    expect(tier?.word).toBe(calendarText.optionsExpiry.notProvided)
  })
})

/**
 * 事件码是卡片认行的**唯一身份**（`titleKey` 是已经本地化好的名字，换界面语言就变）。
 * 这个码今天写在三处：产出方（标准表日程）、名表、卡片。三处任一处漂移，卡片都会静默失效——
 * 数字还在、只是永远挂不到那一行上。所以交叉断言，改一边另一边就红。
 */
it('matches the one event code the schedule writes and the name table knows', () => {
  expect(optionsExpiryEventKey).toBe(optionsExpirySchedulePolicy.eventKey)
  expect(calendarNamesFor(optionsExpiryEventKey)).toBeDefined()
})