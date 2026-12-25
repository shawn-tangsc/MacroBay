import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import type { NewsInterpretationBody } from '@capabilities/briefing/browser'
import { newsPushBodyOf, newsTitleOf } from '@capabilities/intelligence'
import { singleShotDeepReviewOf } from '@capabilities/intelligence'
import { createSourceCatalog } from '@capabilities/data-sources/browser'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

const catalog = createSourceCatalog(sourceCatalogEntries)

/**
 * 推送正文（读者唯一看得见的东西）逐条钉死（用户 2026-12-13 截图后改）：
 * 标题走中文译文、来源不粘进标题、第四段只放作废条件、不出现方向词、不截半句、不印 markdown。
 *
 * 夹具取真库那条被推上手机的快照（`mi-ar-f461c3f8`）：触发事实是英文标题，同一条证据下
 * 另有一条带中文标题的事实——这正是「有译文却印英文」的那种形状。
 */
const snapshot = {
  asOf: '2026-12-13T14:02:00.000Z',
  facts: [
    {
      factId: 'triggered-news:item-binance-square-news:398378396128826',
      evidenceRefId: 'item-binance-square-news:398378396128826',
      metric: 'news-sentiment', domain: 'sentiment', sourceId: 'binance-square-news',
      sourceUrl: 'https://www.binance.com/en/square/post/398378396128826',
      subjectLabel: 'Glassnode: Bitcoin Holders’ Unrealized Losses Hit Record $460 Billion',
      value: 'bearish · strength 3/5｜Glassnode: Bitcoin Holders’ Unrealized Losses Hit Record $460 Billion'
    },
    {
      factId: 'mi-fact-event-efa6ff99',
      evidenceRefId: 'item-binance-square-news:398378396128826',
      metric: 'news-sentiment', domain: 'sentiment', sourceId: 'binance-square-news',
      sourceUrl: null,
      subjectLabel: null,
      value: 'bearish · strength 3/5｜Glassnode：比特币持有者未实现亏损创纪录达4600亿美元'
    }
  ],
  evidenceRefs: [{
    evidenceRefId: 'item-binance-square-news:398378396128826',
    // 真库同一行：发布 13:52Z（分析 14:02Z 之后才开始，别拿分析时刻顶发布时刻）。
    publishedAt: '2026-12-13T13:52:23.000Z'
  }],
  trigger: { factId: 'triggered-news:item-binance-square-news:398378396128826', itemId: 'item-binance-square-news:398378396128826' }
} as unknown as EvidenceSnapshot

const body = {
  analysisKind: 'news', schemaVersion: 1,
  what: {
    evidenceRefId: 'item-binance-square-news:398378396128826', actor: '',
    action: '据报道，Glassnode 的当前数据是未实现亏损 3550 亿美元，其中大部分由长期持有者（持币满 155 天）承担，而 4600 亿美元是 12 月 5 日价格低点时的峰值（[链捕手](https://www.chaincatcher.com/zh-tw/article/2312585)）。',
    whyRelated: '影响主要落在 BTC 现货与永续合约：按持币满 155 天计的持有者账面亏损，会改变这批人的减仓与继续持有决定。',
    stance: 'bearish'
  },
  reading: { checks: [], contradiction: false, verdict: 'supports' },
  outlook: {
    direction: 'bearish',
    mechanism: '影响主要落在 BTC 现货与永续合约。',
    watchFor: [],
    invalidationText: '如果 Glassnode 后续数据里，未实现亏损不再主要由持有 BTC 满 155 天的长期持有者承担，这个看法就不成立。',
    invalidation: { refKind: 'instant', at: '2026-12-13T08:50:00.000Z' }
  },
  gaps: []
} as unknown as NewsInterpretationBody

const render = (overrides?: Partial<NewsInterpretationBody>) =>
  newsPushBodyOf({ snapshot, body: { ...body, ...(overrides ?? {}) } as NewsInterpretationBody, language: 'zh-CN', timeZone: 'Asia/Shanghai', catalog: catalog })

describe('推送正文：标题', () => {
  it('takes the Chinese title even when the trigger fact carries the English one', () => {
    expect(newsTitleOf(snapshot)).toBe('Glassnode：比特币持有者未实现亏损创纪录达4600亿美元')
  })

  it('falls back to the original title when no translation exists, without blocking', () => {
    const englishOnly = {
      ...snapshot,
      facts: [snapshot.facts[0]]
    } as unknown as EvidenceSnapshot
    expect(newsTitleOf(englishOnly)).toBe('Glassnode: Bitcoin Holders’ Unrealized Losses Hit Record $460 Billion')
  })

  it('puts the bare id first, then the received line, then the source on its own line', () => {
    const text = render()
    // 通知标题由平台给（不在这份正文里）；正文的第一个非空行是**裸 id**，不带任何前缀。
    const lines = text.split('\n')
    expect(lines[0]).toBe('item-binance-square-news:398378396128826')
    expect(lines[1]).toBe('')
    expect(lines[2]).toBe('刚刚收到消息：Glassnode：比特币持有者未实现亏损创纪录达4600亿美元')
    expect(lines[3]).toBe('币安广场')
    // 全文只出现一次，且没有「素材 id：」这类前缀。
    expect(text.split('item-binance-square-news:398378396128826')).toHaveLength(2)
    expect(text).not.toContain('素材 id')
  })
})

describe('推送正文：第四段', () => {
  it('prints only the invalidation sentence under the new title — no direction word', () => {
    const text = render()
    expect(text).toContain('什么情况下这个看法会变')
    const section = text.split('什么情况下这个看法会变\n')[1]!.split('\n')[0]!
    expect(section).toBe(body.outlook.invalidationText)
    for (const word of ['偏空', '偏多', '中性', '强度', '我的判断']) expect(text).not.toContain(word)
  })

  it('prints no section at all when the sentence is missing — not even the title', () => {
    const text = render({ outlook: { ...body.outlook, invalidationText: undefined } as never })
    expect(text).not.toContain('什么情况下这个看法会变')
  })

  it('keeps a long invalidation whole instead of cutting it at 60 characters', () => {
    const text = render()
    expect(text).toContain(body.outlook.invalidationText!)
    expect(text).not.toMatch(/[…]\s*$/u)
  })
})

describe('推送正文：建议深评', () => {
  it('keeps the 22:35 model reason whole from parser to push body', () => {
    // 22:35 真机（mi-ar-86eeda5c）的 q7 原话：推送里只显示到「这一价」，后半句被代码切掉。
    // 单次结构化输出后 reason 是 JSON 字段原话：只 trim，不按字数/空格/句号改写或截断。
    const reason = '这组数据里，1,733 倍与 26 美元这一价位对不上，需要 OG 查充值'
    const parsed = singleShotDeepReviewOf({ deepReview: { transfer: true, reason } }, 33)
    if (parsed === undefined || parsed.transfer !== true) throw new Error('expected transfer:true with a reason')
    expect(parsed.reason).toBe(reason)

    const text = render({ deepReview: parsed })
    const line = text.split('建议深评\n')[1]!.split('\n')[0]!
    expect(line).toBe(reason)
  })

  it('prints the title and the model sentence between 第四段 and 原文链接', () => {
    const text = render({ deepReview: { transfer: true, reason: '标题说开放，规则原文却写不认可也不反对' } })
    expect(text).toContain('建议深评')
    // 理由原样：模型怎么说就怎么印，不改写、不截断。
    expect(text).toContain('标题说开放，规则原文却写不认可也不反对')
    const judgementAt = text.indexOf('什么情况下这个看法会变')
    const deepAt = text.indexOf('建议深评')
    const linkAt = text.indexOf('原文链接')
    expect(deepAt).toBeGreaterThan(judgementAt)
    expect(deepAt).toBeLessThan(linkAt)
    // 标题独占一行，理由在下一行（与其它段同一个形状）。
    expect(text).toContain('建议深评\n标题说开放，规则原文却写不认可也不反对')
  })

  it('prints no block at all when the judgement is 不转', () => {
    const text = render({ deepReview: { transfer: false } })
    expect(text).not.toContain('建议深评')
    expect(text).not.toContain('要转')
  })

  it('prints no block at all when deepReview is absent', () => {
    expect(render()).not.toContain('建议深评')
  })

  it('keeps the title alone when 建议深评 carries no sentence — no empty line', () => {
    const text = render({ deepReview: { transfer: true } })
    // 这一块就是标题本身：段内不留空行（段落之间那一个空行是模板的统一分隔）。
    expect(text.split('\n\n')).toContain('建议深评')
  })

  it('never says 已转出 / 尚未送出 / 已转深评', () => {
    const text = render({ deepReview: { transfer: true, reason: '标题说开放，规则原文却写不认可也不反对' } })
    for (const word of ['已转出', '尚未送出', '已转深评']) expect(text).not.toContain(word)
  })
})

describe('推送正文：出处 · 发布', () => {
  it('prints who reported it and when, right after 发生了什么', () => {
    const text = render()
    expect(text).toContain('出处：币安广场 · 发布 ')
    const whatAt = text.indexOf('发生了什么')
    const publicationAt = text.indexOf('出处：币安广场 · 发布 ')
    const marketAt = text.indexOf('影响哪个市场')
    expect(publicationAt).toBeGreaterThan(whatAt)
    expect(publicationAt).toBeLessThan(marketAt)
  })

  it('omits the whole line when the evidence carries no publish time and no source is known', () => {
    const noMeta = {
      ...snapshot,
      facts: snapshot.facts.map(fact => ({ ...fact, sourceId: undefined })),
      evidenceRefs: [{ evidenceRefId: 'item-binance-square-news:398378396128826' }]
    } as unknown as EvidenceSnapshot
    const text = newsPushBodyOf({ snapshot: noMeta, body, language: 'zh-CN', timeZone: 'Asia/Shanghai', catalog: catalog })
    expect(text).not.toContain('出处')
    expect(text).not.toContain('未知时间')
  })

  it('never prints the analysis instant as the publish time', () => {
    const text = render()
    // 快照 asOf 14:02Z（= 22:02 +8）是**分析时刻**；发布是 13:52Z（= 21:52 +8）。两者不许混。
    expect(text).toContain('21:52')
    expect(text).not.toContain('22:02')
  })
})

describe('推送正文：格式', () => {
  it('never prints markdown link syntax', () => {
    const text = render()
    expect(text).toContain('（链捕手）')
    expect(text).not.toContain('](')
    expect(text).not.toContain('chaincatcher.com')
  })
})

/** 守卫：那句「你订阅了…」不许再出现在任何源码里（中英各一份）。 */
describe('守卫：订阅说明句已删除', () => {
  it('appears nowhere under products and platform', () => {
    const sentences = ['你订阅了信号触发的分析结论提醒', 'You subscribed to signal-triggered analysis conclusions']
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue
        const path = join(dir, entry)
        const stat = statSync(path)
        if (stat.isDirectory()) { walk(path); continue }
        if (!/\.(?:ts|tsx)$/u.test(entry) || /\.test\.tsx?$/u.test(entry)) continue
        const text = readFileSync(path, 'utf8')
        for (const sentence of sentences) if (text.includes(sentence)) offenders.push(`${path}: ${sentence}`)
      }
    }
    walk(join(process.cwd(), 'products'))
    walk(join(process.cwd(), 'platform'))
    expect(offenders).toEqual([])
  })
})
