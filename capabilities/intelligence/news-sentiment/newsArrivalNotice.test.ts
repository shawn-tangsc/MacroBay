import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { NotificationAction, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { NEWS_ARRIVAL_HEADLINE_LIMIT, readerTimeLabel, renderNewsArrival } from '../contracts/newsArrivalSentences'
import {
  buildNewsArrivalRequest,
  isNewsArrivalFresh,
  isNewsArrivalWorthNotifying,
  newsArrivalNoticePolicy,
  notifyNewsArrival,
  type NewsArrivalNoticeInput
} from './newsArrivalNotice'

/**
 * 到达提醒（R40）的判据：**按量级**（2026-12-13 改）。
 *
 * 量级口径落地后，旧的那一位不再由评分写；这里若还读它，提醒会在它停写那天静默消失。
 * 判据只有 `entersList` 一处（阈值住 `newsSentimentMagnitude`），本文件不写数字、不换算。
 *
 * 判据都来自 R40 需求稿 §1 / §5 / §6：低重要性 = 量级不到门槛或例行公告；缺席＝不知道，不发；
 * 动作只到舆情页，所以文案不许出现「查看这条」。
 */
const BASE: NewsArrivalNoticeInput & { sourceName: string } = {
  itemId: 'item-a',
  headline: 'SEC Approves Spot Ethereum ETF Options',
  sourceName: 'CoinDesk RSS',
  publishedAt: '2026-10-24T12:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  // 常态：判定发生在发布后一小时，落在 6 小时新鲜窗口内。
  now: '2026-10-24T13:00:00.000Z'
}

describe('isNewsArrivalWorthNotifying', () => {
  it('holds back everything below the list threshold', () => {
    // 2 是最容易被写回「比门槛少一档」的边界，所以单独钉一次。
    expect(isNewsArrivalWorthNotifying({ title: 'A quiet weekend', polarity: 'neutral', impactGrade: { score: 1, magnitude: 1 } })).toBe(false)
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish', impactGrade: { score: 2, magnitude: 2 } })).toBe(false)
  })

  it('sends as soon as the magnitude reaches the list threshold', () => {
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish', impactGrade: { score: 8, magnitude: 3 } })).toBe(true)
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish', impactGrade: { score: 20, magnitude: 8 } })).toBe(true)
  })

  it('judges importance without looking at direction', () => {
    // 中性但量级高也是「重要但没方向」，读者该知道。
    expect(isNewsArrivalWorthNotifying({ title: 'Exchange publishes quarterly attestation', polarity: 'neutral', impactGrade: { score: 12, magnitude: 4 } })).toBe(true)
  })

  it('says nothing when the magnitude is absent — including a row that only carries the retired score', () => {
    // 旧行只有已作废的那一位、没有量级：不知道就不弹。不许回落、不许换算。
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish' })).toBe(false)
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish', impactGrade: {} })).toBe(false)
    // 量级越界/非整数＝不知道（契约把「不是 1–10 的整数」判成没值）。
    expect(isNewsArrivalWorthNotifying({ title: 'Ether ETF options approved', polarity: 'bullish', impactGrade: { magnitude: 12 } })).toBe(false)
  })

  it('holds back routine announcements — the existing routine rule decides, not a second one', () => {
    // 例行公告：中性 + 例行标题。量级闸已经过了，仍由这条规则压住。
    expect(isNewsArrivalWorthNotifying({ title: 'OKX to Perform Scheduled Maintenance on the RFQ System', polarity: 'neutral', impactGrade: { score: 12, magnitude: 4 } })).toBe(false)
    // 同一条标题若是利空的真事故，那是新闻、不是例行公告。
    expect(isNewsArrivalWorthNotifying({ title: 'System maintenance caused a 6-hour outage', polarity: 'bearish', impactGrade: { score: 12, magnitude: 4 } })).toBe(true)
  })
})

describe('renderNewsArrival', () => {
  it('puts the source and the story in the title, and only the reader-local time in the body', () => {
    const zh = renderNewsArrival({ ...BASE, locale: 'zh-CN' })!
    expect(zh.title).toBe('CoinDesk RSS · SEC Approves Spot Ethereum ETF Options')
    // 2026-10-24T12:00Z 在 Asia/Shanghai 是 20:00。**方向不外显**：正文里没有偏多/偏空。
    expect(zh.body).toBe('10-24 20:00')
    expect(zh.reason).not.toBe('')
  })

  it('uses the reader’s time zone, not the machine one', () => {
    const tokyo = renderNewsArrival({ ...BASE, locale: 'zh-CN', timeZone: 'Asia/Tokyo' })!
    expect(tokyo.body).toBe('10-24 21:00')
  })

  it('truncates a long headline but never the source', () => {
    const long = 'X'.repeat(NEWS_ARRIVAL_HEADLINE_LIMIT + 40)
    const zh = renderNewsArrival({ ...BASE, headline: long, locale: 'zh-CN' })!
    expect(zh.title.startsWith('CoinDesk RSS · ')).toBe(true)
    expect(zh.title.endsWith('…')).toBe(true)
    expect(zh.title.length).toBeLessThan('CoinDesk RSS · '.length + NEWS_ARRIVAL_HEADLINE_LIMIT + 1)
  })

  it('says the time is unknown instead of printing an unformattable one', () => {
    const zh = renderNewsArrival({ ...BASE, publishedAt: 'not-a-time', locale: 'zh-CN' })!
    expect(zh.body).toBe('时间未知')
    expect(readerTimeLabel('not-a-time', 'Asia/Shanghai')).toBe('')
  })
})

/**
 * 动作描述由产品注入（P5），能力包只透传；这里用一份真实形态的夹具，
 * 断言「原样放进 actions」，而不是在包内拼一个。
 */
const TEST_ACTION: NotificationAction = Object.freeze({
  id: 'open-sentiment',
  kind: 'open',
  labelRef: Object.freeze({
    scope: 'product',
    productId: 'market-intelligence',
    key: 'notification.action.market-intelligence.open-sentiment'
  }),
  deeplink: Object.freeze({ scope: 'product', productId: 'market-intelligence', pageId: 'intelligence' })
})

/** 事件身份由产品注入（P5）；这条夹具逐字等于产品今天给的那份。 */
const TEST_EVENT = {
  eventTypeId: 'market-intelligence.news.item-arrived',
  action: TEST_ACTION
} as const

const notify = (
  submit: Parameters<typeof notifyNewsArrival>[0],
  input: Parameters<typeof notifyNewsArrival>[1],
  grade: Parameters<typeof notifyNewsArrival>[2]
) => notifyNewsArrival(submit, input, grade, TEST_EVENT)

describe('buildNewsArrivalRequest', () => {
  it('targets the desktop-only event with one action that only opens the news page', () => {
    const request = buildNewsArrivalRequest(BASE, TEST_ACTION)!
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { itemId: 'item-a' } })
    expect(request.actions).toHaveLength(1)
    expect(request.actions[0]).toMatchObject({ id: 'open-sentiment', kind: 'open' })
    expect(request.actions[0]?.deeplink).toMatchObject({ scope: 'product', productId: 'market-intelligence' })
    // 动作标签走产品文案键（记录里存引用，切语言后历史通知的按钮跟着变）。这一版只打开页面，
    // 所以那个键的句子必须是「打开舆情」——逐字判据在 `newsSentimentTierWords.test.ts`，
    // 这里钉住「用的是那个键」，不然句子对了、键接错了也看不出来。
    expect(request.actions[0]?.labelRef).toMatchObject({
      scope: 'product',
      productId: 'market-intelligence',
      key: 'notification.action.market-intelligence.open-sentiment'
    })
  })

  it('refuses to build a notice without a source name', () => {
    expect(buildNewsArrivalRequest({ ...BASE, sourceName: '   ' }, TEST_ACTION)).toBeUndefined()
  })

  it('always ships both languages, so switching the app language does not empty an old record', () => {
    const request = buildNewsArrivalRequest(BASE, TEST_ACTION)!
    expect(Object.keys(request.rendered ?? {}).sort()).toEqual(['en-US', 'zh-CN'])
  })
})

describe('notifyNewsArrival', () => {
  it('submits the registered event id and swallows a submission failure', async () => {
    // 事件 id 在提交那一刻的实参上：生产者门禁靠它证明「这条事件真的有人发」。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => {
      throw new Error('runtime down')
    })
    await expect(notify(submit, BASE, { score: 20, magnitude: 8 })).resolves.toBeUndefined()
    expect(submit).toHaveBeenCalledTimes(1)
    expect((submit.mock.calls[0]![0] as NotificationSubmitRequest).eventTypeId).toBe('market-intelligence.news.item-arrived')
  })

  it('sends one notice per item — five stories make five notices, never one merged line', async () => {
    // PRD §4：每条一弹、不合并。合并成「本轮 N 条」会让点开失去意义。
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<unknown> => ({ kind: 'accepted', recordId: 'r' }))
    for (let index = 0; index < 5; index += 1) {
      await notify(submit, { ...BASE, itemId: `item-${index}` }, { score: 15, magnitude: 5 })
    }
    expect(submit).toHaveBeenCalledTimes(5)
    const dedupeIds = submit.mock.calls.map((call) => {
      const request = call[0] as NotificationSubmitRequest
      return request.dedupeVars.builder === 'template' ? request.dedupeVars.vars.itemId : undefined
    })
    expect(new Set(dedupeIds).size).toBe(5)
  })

  it('does nothing at all when no submission point is wired', async () => {
    await expect(notify(undefined, BASE, { score: 20, magnitude: 8 })).resolves.toBeUndefined()
  })
})

/**
 * 用户 2026-11-16 定、2026-12-02 再次纠正：**舆情弹桌面、不进通知中心**。
 *
 * 判据只有一处：量级过 `entersList` 就走桌面那条事件，否则一条都不提交。
 */
describe('desktop only, never the centre (2026-12-02)', () => {
  const accepted = async (_request: NotificationSubmitRequest): Promise<unknown> => ({ kind: 'accepted', recordId: 'r' })

  it('pops the desktop as soon as the magnitude reaches the list threshold', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, BASE, { score: 8, magnitude: 3 })
    expect(submit).toHaveBeenCalledTimes(1)
    expect((submit.mock.calls[0]![0] as NotificationSubmitRequest).eventTypeId)
      .toBe('market-intelligence.news.item-arrived')
  })

  it('still pops the desktop for a major story', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, BASE, { score: 20, magnitude: 8, sensitivity: 'high' })
    expect((submit.mock.calls[0]![0] as NotificationSubmitRequest).eventTypeId)
      .toBe('market-intelligence.news.item-arrived')
  })

  it('says nothing at all below the threshold, and nothing when the magnitude is absent', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, BASE, { score: 2, magnitude: 2 })
    await notify(submit, BASE, { score: 1, magnitude: 1 })
    await notify(submit, BASE, undefined)
    await notify(submit, BASE, {})
    expect(submit).not.toHaveBeenCalled()
  })
})

/**
 * 用户 2026-11-22：**发布时间距今超过 6 小时不弹**。
 *
 * 事故现场：归一化队列被行情数据饿死约 45 小时，恢复后一次性补建 11-20 的条目；到达判据只看
 * 「本轮是不是第一次建出条目」，于是 11-20 的公告在 11-22 凌晨被当成新消息集中弹出。
 * 这里钉的是「补建、补判都不是新消息」——判定迟到不能把旧闻变成提醒。
 */
describe('only a freshly published story may ring (six-hour freshness window)', () => {
  const accepted = async (): Promise<unknown> => ({ kind: 'accepted', recordId: 'r' })

  it('stays silent when the story was published more than six hours before the judgment', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, {
      ...BASE,
      publishedAt: '2026-10-24T06:59:59.999Z',
      now: '2026-10-24T13:00:00.000Z'
    }, { score: 20, magnitude: 8 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('still rings inside the window, and the exact six-hour edge still rings', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, {
      ...BASE,
      itemId: 'item-edge',
      publishedAt: '2026-10-24T07:00:00.000Z',
      now: '2026-10-24T13:00:00.000Z'
    }, { score: 20, magnitude: 8 })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('keeps a whole late backlog quiet: five backfilled stories judged now ring zero times', async () => {
    // 今天凌晨的真实时间：条目 2026-11-20T09:32:10.513Z 发布，判定 2026-11-21T20:49:29.982Z。
    const submit = vi.fn(accepted)
    for (let index = 0; index < 5; index += 1) {
      await notify(submit, {
        ...BASE,
        itemId: `item-backlog-${index}`,
        publishedAt: '2026-11-20T09:32:10.513Z',
        now: '2026-11-21T20:49:29.982Z'
      }, { score: 20, magnitude: 8 })
    }
    expect(submit).not.toHaveBeenCalled()
  })

  it('treats a clock-skewed future timestamp as fresh rather than swallowing the alert', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, {
      ...BASE,
      publishedAt: '2026-10-24T13:00:30.000Z',
      now: '2026-10-24T13:00:00.000Z'
    }, { score: 20, magnitude: 8 })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('refuses to guess when either timestamp is unreadable — fail closed', async () => {
    const submit = vi.fn(accepted)
    await notify(submit, { ...BASE, publishedAt: 'not-a-date', now: '2026-10-24T13:00:00.000Z' }, { score: 20, magnitude: 8 })
    await notify(submit, { ...BASE, now: 'not-a-date' }, { score: 20, magnitude: 8 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('keeps the freshness window itself as the only clock rule', () => {
    expect(newsArrivalNoticePolicy.maximumAgeMs).toBe(6 * 60 * 60 * 1000)
    expect(isNewsArrivalFresh({ publishedAt: '2026-10-24T07:00:00.000Z', now: '2026-10-24T13:00:00.000Z' })).toBe(true)
    expect(isNewsArrivalFresh({ publishedAt: '2026-10-24T06:59:00.000Z', now: '2026-10-24T13:00:00.000Z' })).toBe(false)
  })
})

/**
 * 守卫（Chief 2026-12-13 写死）：这个文件里**不许再出现**已作废的那一位、也不许自己写闸门数字。
 *
 * 判据必须来自 `entersList`；一旦有人把数字或旧字段写回来，阈值就有了第二份、退役也会被悄悄逆转。
 */
describe('arrival judge keeps no second threshold', () => {
  const source = readFileSync(join(__dirname, 'newsArrivalNotice.ts'), 'utf8')
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')

  it('does not read the retired score', () => {
    expect(code).not.toContain('strength')
    expect(source).not.toContain('strength')
  })

  it('does not write the gate numbers itself', () => {
    // 只看代码：字面 3 / 7 / 9 一个都不许有（注释里的年份与日期不在等号/比较/数组里）。
    expect(code).not.toMatch(/(?<![\d.-])[379](?![\d.-])/u)
  })
})
