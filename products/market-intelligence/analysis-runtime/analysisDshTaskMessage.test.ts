import { describe, expect, it } from 'vitest'

import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import { validateNewsInterpretation } from '@capabilities/intelligence'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'
import { buildNewsAnalysisMessages } from '@capabilities/intelligence'
import { buildDshAnalysisTaskMessages } from './analysisDshTaskMessage'

/**
 * 发给生肖 bot 的消息：只有「任务 + 冻结核据 + 输出契约」，**没有产品侧人设**。
 * 用户 2026-12-06：酉鸡有自己的 skill，别拿「你是数字货币市场分析器」盖掉它。
 */
const messages = () => buildDshAnalysisTaskMessages({
  task: { role: 'scheduledOpen', slot: 'asia', asOf: '2026-12-06T00:00:00.000Z', language: 'zh-CN', trigger: '定时到点：亚洲盘开盘' },
  facts: [{ factRef: 'f1', metric: 'price-return-1h-pct', value: 0.4 }],
  evidenceRefs: [{ evidenceRefId: 'e1' }]
})

describe('DSH 任务消息', () => {
  it('carries the task, the frozen evidence and the output contract', () => {
    const [message] = messages()
    expect(message!.role).toBe('user')
    const text = message!.content
    expect(text).toContain('这次的任务')
    expect(text).toContain('scheduledOpen')
    expect(text).toContain('2026-12-06T00:00:00.000Z')
    expect(text).toContain('factRef')
    expect(text).toContain('f1')
    expect(text).toContain('结论')
    // 契约字段还在：少了它下游就没法校验。
    expect(text).toContain('summary')
    expect(text).toContain('directions')
  })

  it('carries the previous session readings, and says so when there are none', () => {
    const withPrevious = buildDshAnalysisTaskMessages({
      task: { role: 'scheduledOpen', slot: 'europe', asOf: '2026-12-06T08:00:00.000Z', language: 'zh-CN', trigger: '定时到点：欧洲盘开盘' },
      facts: [], evidenceRefs: [],
      previousSession: { triggerKey: 'schedule.asia.open', asOf: '2026-12-06T00:00:00.000Z', readings: [{ metric: 'price-return-24h', value: '-1.86', unit: 'percent', observedAt: '2026-12-06T00:00:00.000Z' }] }
    })
    expect(withPrevious[0]!.content).toContain('上一个盘口（schedule.asia.open')
    expect(withPrevious[0]!.content).toContain('price-return-24h')
    // 没有上一盘读数时，第一段只能写缺口——消息里必须明确这句话。
    const withoutPrevious = buildDshAnalysisTaskMessages({
      task: { role: 'scheduledOpen', slot: 'europe', asOf: '2026-12-06T08:00:00.000Z', language: 'zh-CN', trigger: '定时到点' },
      facts: [], evidenceRefs: []
    })
    expect(withoutPrevious[0]!.content).toContain('这次没有上一盘的读数')
  })

  it('forbids naming a session the evidence does not carry', () => {
    // 用户 16:5x：模型写「欧洲时段的短线买盘…」，可快照里没有任何场次字段——那是编的归因。
    const [message] = messages()
    expect(message!.content).toContain('不要给时段安名字')
    expect(message!.content).toContain('15 分钟 / 2 小时 / 24 小时 / 3 天')
  })

  it('never carries the product-side persona or the profile section', () => {
    const [message] = messages()
    const text = message!.content
    // 这两句是产品侧提示词的开头与导读标题：出现在 DSH 消息里就是把 bot 的人设盖掉了。
    expect(text).not.toContain('你是数字货币市场分析器')
    expect(text).not.toContain('本次导读')
    for (const role of messages()) expect(role.role).toBe('user')
  })

  it('passes the orchestration rules as task requirements, not as persona', () => {
    const [message] = buildDshAnalysisTaskMessages({
      task: { role: 'newsSentiment', asOf: '2026-12-06T00:00:00.000Z', language: 'zh-CN', trigger: '新闻触发' },
      facts: [], evidenceRefs: [],
      taskRules: ['**这条新闻的身份**：某来源 2026-12-05 报道《标题》']
    })
    expect(message!.content).toContain('这条新闻的身份')
    expect(message!.content).not.toContain('你是数字货币市场分析器')
  })
})

/**
 * 申猴（重点舆情）走的是**单发线的新闻契约**，不是市场那份大 JSON（用户 2026-12-07）。
 *
 * 这条分支必须存在的原因：直接给申猴市场契约，它会按 conclusion/knownFacts 写，而新闻线
 * 的 13 条校验按 what/reading/outlook/gaps 判——整片拒收，比切之前更糟。
 */
describe('DSH 任务消息：舆情档用新闻契约', () => {
  const news = () => buildDshAnalysisTaskMessages({
    task: { role: 'news-sentiment', asOf: '2026-12-07T01:00:00.000Z', language: 'zh-CN', trigger: 'signal.news-sentiment.strong-story' },
    facts: [{ factRef: 'f1', metric: 'news-sentiment', value: 4 }],
    evidenceRefs: [{ evidenceRefId: 'e1' }],
    taskRules: ['第一段必须以身份行原样开头：2026-12-07 09:00 GMT+8 收到 CoinDesk 的《某标题》。']
  })

  it('names the five parts and the news contract fields', () => {
    const text = news()[0]!.content
    expect(text).toContain('news-sentiment')
    // 新闻契约的四块：what / reading / outlook / gaps。
    expect(text).toContain('"what"')
    expect(text).toContain('"reading"')
    expect(text).toContain('"outlook"')
    expect(text).toContain('"gaps"')
    // 身份行由代码拼：任务规则原样带上，模型只负责照抄开头。
    expect(text).toContain('第一段必须以身份行原样开头')
  })

  it('never puts the market contract in front of the news author', () => {
    const text = news()[0]!.content
    // 市场契约的字段一个都不许出现，否则模型会照它写、被新闻 13 条整片拒收。
    expect(text).not.toContain('knownFacts')
    expect(text).not.toContain('transmissionHypotheses')
    expect(text).not.toContain('nextCatalysts')
    // 盘口那两段 sessionPlan 规则也不属于新闻档。
    expect(text).not.toContain('sessionPlan')
    expect(text).not.toContain('定时盘口这一档')
  })
})

function fixtureSnapshotForSlice() {
  return {
    id: 'mi-es-q', schemaVersion: 1, eventGroupId: 'mi-eg-q', asOf: '2026-12-07T02:38:00.000Z',
    dataCutoff: '2026-12-07T02:38:00.000Z', snapshotHash: 'h', profileId: 'crypto-market-analysis-v1',
    facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: '2026-12-07T02:38:00.000Z',
    policyVersion: 'p'
  }
}

describe('申猴任务消息给的是短句柄，不是长 id（2026-12-07 三类失败的同根因）', () => {
  it('hands the model handles, and those handles pass validation; raw ids do not', () => {
    const asOf = '2026-12-07T04:40:39.480Z'
    const queryRef = `query:policy-path-market:macro:fomc:policy-next-meeting-date:${asOf}:96`
    const itemId = 'item-binance-square-news:396159281387645'
    const trigger = {
      factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Copper Falls', sourceId: 'binance-square-news', value: 'excerpt', observedAt: asOf
    }
    const policy = {
      factId: 'mi-fact-fomc-date', evidenceRefId: queryRef, metric: 'policy-next-meeting-date', domain: 'macro',
      subject: 'fomc', value: '2026-12-09', unit: null, observedAt: asOf
    }
    const market2 = { ...policy, factId: 'mi-fact-etf', evidenceRefId: 'mi-ev-etf', metric: 'etf-net-flow-usd', value: -2.92, unit: 'percent' }
    const [message] = buildDshAnalysisTaskMessages({
      task: { role: 'news-sentiment', asOf, language: 'zh-CN', trigger: 'signal.news-sentiment.strong-story', timeZone: 'UTC' },
      facts: [trigger, policy, market2],
      evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: queryRef }, { evidenceRefId: 'mi-ev-etf' }]
    })
    const content = String(message!.content)
    // 长 id 不进消息：模型看得见什么就会抄什么。
    expect(content).not.toContain(queryRef)
    expect(content).toContain('"factRef":"f')
    expect(content).toContain('"evidenceRef":"e')
    const factsJson = JSON.parse(content.slice(content.indexOf('{"asOf"')) as string) as {
      facts: readonly { factRef: string; evidenceRef?: string }[]
      marketFactRefs: readonly string[]
    }
    const policyLine = factsJson.facts.find(line => line.factRef.startsWith('f'))!
    const snapshot = {
      facts: [trigger, policy, market2].map(fact => ({ factId: fact.factId, evidenceRefId: fact.evidenceRefId, metric: fact.metric, domain: fact.domain, observedAt: fact.observedAt, value: fact.value })),
      evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: queryRef }, { evidenceRefId: 'mi-ev-etf' }],
      trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
    }
    const clock = (iso: string): string => formatShellInstant(iso, { timeZone: 'UTC', locale: 'zh-CN', precision: 'minute' })
    const output = (watchRef: string, invalidationRef: string) => ({
      what: { evidenceRef: `news:${itemId}`, actor: '据报道，', action: '铜价下跌。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: 'mi-ev-etf', effect: 'supports', statement: `净流出 -2.92%，截至 ${clock(asOf)}。` },
          { evidenceRef: queryRef, effect: 'contradicts', statement: `政策日程 12-09，截至 ${clock(asOf)}。` }
        ],
        contradiction: true, verdict: 'supports'
      },
      outlook: { direction: 'bearish', mechanism: '短期偏空。', watchFor: [{ refKind: 'fact', ref: watchRef }], invalidation: { refKind: 'fact', factRef: invalidationRef } },
      gaps: []
    })
    const context = { catalog: productSourceCatalogReader, timeZone: 'UTC', proseLanguage: 'zh-CN' as const, identityLine: `${clock(asOf)} 收到 Binance Square news：Copper Falls` }
    // 句柄能还原：校验认。
    const okResult = validateNewsInterpretation(JSON.stringify(output(policyLine.factRef, policyLine.factRef)), snapshot as never, context)
    expect(okResult.ok).toBe(true)
    // 长 id 还原不了：**丢掉那一条读数并记下来，正文照发**（2026-12-09 起内容判定不再拦稿；
    // 2026-12-15 之前这里期望 `ok:false` + detail 是那条长 id）。
    const badResult = validateNewsInterpretation(JSON.stringify(output(queryRef, queryRef)), snapshot as never, context)
    if (!badResult.ok) throw new Error(`expected ok, got ${badResult.rule}`)
    // 长 id 指向的是政策/日历读数，不是市场读数：记 `news-check-not-market` 并带上那条 id，
    // 那一条读数不进正文，其余照发（旧行为是把整条解读作废、detail 只给那条长 id）。
    // 长 id 还原不到：盯什么与失效条件各记一条（盯什么那条带上那条 id），正文照发。
    // 旧行为是把整条解读作废、detail 只给那条长 id。
    expect(badResult.unchecked.map(note => note.rule)).toContain('news-watch-unresolvable')
    expect(badResult.unchecked.map(note => note.detail)).toContain(queryRef)
    expect(badResult.unchecked.map(note => note.rule)).toContain('news-invalidation-unresolvable')
  })
})

describe('合格判据：两条提示词共用同一份文本（2026-12-07）', () => {
  it('writes the same five questions into both the product prompt and the monkey task message', () => {
    const asOf = '2026-12-07T02:38:00.000Z'
    const itemId = 'item-binance-square-news:396159281387645'
    const trigger = {
      factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Copper Falls', sourceId: 'binance-square-news', value: 'excerpt', observedAt: asOf
    }
    const [dshMessage] = buildDshAnalysisTaskMessages({
      task: { role: 'news-sentiment', asOf, language: 'zh-CN', trigger: 'signal.news-sentiment.strong-story', timeZone: 'Asia/Shanghai' },
      facts: [trigger],
      evidenceRefs: [{ evidenceRefId: `news:${itemId}` }]
    })
    const dshText = String(dshMessage!.content)
    const productText = buildNewsAnalysisMessages({ ...fixtureSnapshotForSlice(), facts: [trigger] } as never)
      .map(message => String(message.content)).join('\n')
    for (const text of [dshText, productText]) {
      // 五个问题的骨架、三条一票否决、长度、以及「说不出来也要说」——两处必须都有。
      expect(text).toContain('30 秒读完')
      expect(text).toContain('一票否决')
      expect(text).toContain('150–250 字')
      expect(text).toContain('说不出来也要说')
      // 措辞不绑定「新闻」这个词，热点线才能直接复用。
      expect(text).toContain('这条内容')
    }
  })
})

describe('申猴任务消息里的观测时刻：与校验同源（2026-12-07）', () => {
  it('把格式化后的时刻串交给模型，模型照抄就能过校验', () => {
    const asOf = '2026-12-07T02:38:00.000Z'
    const observedAt = '2026-12-07T02:32:00.000Z'
    const itemId = 'item-binance-square-news:396159281387645'
    const market = {
      factId: 'mi-fact-1', evidenceRefId: 'mi-ev-1', metric: 'etf-net-flow-usd', domain: 'capital',
      subject: 'BTC', value: -2.92, unit: 'percent', observedAt
    }
    const market2 = { ...market, factId: 'mi-fact-2', evidenceRefId: 'mi-ev-2', metric: 'funding-rate-percent', observedAt: '2026-12-07T02:30:00.000Z' }
    const trigger = {
      factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Copper Falls', sourceId: 'binance-square-news', value: 'excerpt', observedAt
    }
    const [message] = buildDshAnalysisTaskMessages({
      task: { role: 'news-sentiment', asOf, language: 'zh-CN', trigger: 'signal.news-sentiment.strong-story', timeZone: 'Asia/Shanghai' },
      facts: [trigger, market, market2],
      evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: 'mi-ev-1' }, { evidenceRefId: 'mi-ev-2' }]
    })
    const content = String(message!.content)
    // 与界面同一个格式化函数、分钟精度、读者时区。
    const expected = formatShellInstant(observedAt, { timeZone: 'Asia/Shanghai', locale: 'zh-CN', precision: 'minute' })
    expect(content).toContain(expected)
    // 模型照抄这句，校验就必须过得去（证明两侧读的是同一份串）。
    const result = validateNewsInterpretation(JSON.stringify({
      what: { evidenceRef: `news:${itemId}`, actor: '据报道，', action: '铜价下跌。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: 'mi-ev-1', effect: 'supports', statement: `读数 ${expected}。` },
          { evidenceRef: 'mi-ev-2', effect: 'supports', statement: `费率 ${formatShellInstant(market2.observedAt, { timeZone: 'Asia/Shanghai', locale: 'zh-CN', precision: 'minute' })}。` }
        ],
        contradiction: false, verdict: 'supports'
      },
      outlook: { direction: 'bearish', mechanism: '短期偏空。', watchFor: [{ refKind: 'fact', ref: 'mi-fact-1' }], invalidation: { refKind: 'fact', factRef: 'mi-fact-1' } },
      gaps: []
    }), {
      facts: [trigger, market, market2].map(fact => ({ ...fact })),
      evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: 'mi-ev-1' }, { evidenceRefId: 'mi-ev-2' }],
      trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
    } as never, { catalog: productSourceCatalogReader, timeZone: 'Asia/Shanghai', proseLanguage: 'zh-CN', identityLine: `${expected} 收到 Binance Square news：Copper Falls` })
    expect(result.ok).toBe(true)
  })
})

describe('新闻线任务消息切片（申猴这条路，2026-12-07）', () => {
  it('sends a small slice instead of the whole 163-fact pack', () => {
    const asOf = '2026-12-07T02:38:00.000Z'
    const itemId = 'item-binance-square-news:396159281387645'
    const fact = (index: number) => ({
      factId: `mi-fact-${index}`, evidenceRefId: `mi-ev-${index}`,
      metric: `metric-${index % 5}`, domain: ['macro', 'capital', 'funding', 'cross-asset'][index % 4]!,
      subject: `subject-${index % 4}`, value: index, unit: 'percent',
      observedAt: new Date(Date.parse(asOf) - index * 60_000).toISOString()
    })
    const trigger = {
      factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Copper Falls', sourceId: 'binance-square-news',
      value: 'excerpt body', observedAt: '2026-12-07T02:32:00.000Z'
    }
    const facts = [trigger, ...Array.from({ length: 150 }, (_, index) => fact(index))]
    const [message] = buildDshAnalysisTaskMessages({
      task: { role: 'news-sentiment', asOf, language: 'zh-CN', trigger: 'signal.news-sentiment.strong-story' },
      facts,
      evidenceRefs: facts.map(entry => ({ evidenceRefId: entry.evidenceRefId }))
    })
    const content = String(message!.content)
    const bytes = Buffer.byteLength(content, 'utf8')
    // 真机整包是 148–166KB；切片后必须落到 10KB 量级。
    expect(bytes).toBeLessThanOrEqual(12 * 1024)
    // 触发条目和它自己的证据必须在里面（以句柄形式，长 id 不进消息），否则模型无法引用这条新闻。
    expect(content).toContain('"news":{"evidenceRef":"e')
    expect(content).not.toContain(`triggered-news:${itemId}`)
    expect(content).not.toContain(`news:${itemId}`)
    // 整包 151 条，实际发出去的远小于它。
    expect(content).not.toContain('mi-fact-149')
  })
})
