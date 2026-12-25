import { describe, expect, it } from 'vitest'

import {
  newsReadingOptions,
  newsSingleShotMessages,
  newsSingleShotSystemMessage,
  newsSingleShotUserMessage,
  parseSingleShotJson,
  readSingleShotReadings,
  readSingleShotScore,
  singleShotAudienceOf,
  singleShotDeepReviewOf
} from '@capabilities/intelligence'
import { newsAudiencePolicy, resolveNewsAudienceText } from '@capabilities/briefing/browser'
import { newsSingleShotMagnitudeGuide } from './newsSingleShotSchema'

const options = newsReadingOptions([
  { evidenceRefId: 'ev-a', label: 'A 项：BTC 24 小时 -1.2%，12-09 08:00' },
  { evidenceRefId: 'ev-b', label: 'B 项：ETF 净流出 2.9 亿美元，12-08 收盘' }
])
const SCORE = { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2 }

const promptInput = {
  language: 'zh-CN' as const,
  title: '币安把 24.8 万枚比特币转入新钱包',
  readingsBlock: '本次可用的盘面读数如下：\nA. 指标 = 值（12-09 08:00 UTC）\nB. 指标 = 值（12-08 00:00 UTC）',
  pool: ['BTC', 'ETH', 'NVDA'],
  releaseCandidates: []
}

describe('单次题面（#84）', () => {
  it('system 要求一次只输出一个 JSON 对象；user 含字段结构、评分锚点/闭集与全部任务，不再要求旧 8 行文本', () => {
    const messages = newsSingleShotMessages(promptInput)
    expect(messages.map(message => message.role)).toEqual(['system', 'user'])
    const system = messages[0]!.content
    const user = messages[1]!.content
    expect(system).toContain('只输出一个 JSON 对象')
    expect(system).toContain('不要围栏、标题、解释或复述问题')
    expect(system).toContain('评分锚点')
    expect(system).toContain('不按字数、措辞、方向词或句式判失败')
    expect(user).toContain('"score"')
    expect(user).toContain('"readingsNote"')
    expect(user).toContain('"handoff"')
    // 读数清单整条只贴一次
    expect(user.match(/本次可用的盘面读数如下/g)).toHaveLength(1)
    expect(user).toContain('A. ')
    // 行为约束原样收进题面
    expect(system).toContain('每段只做一件事')
    expect(user).toContain('120 字以内')
    expect(user).toContain('标题已经说过的内容不要复述')
    expect(user).toContain('没有补充')
    expect(user).toContain('不要写方向')
    expect(user).toContain('点名一个具体矛盾')
    expect(user).toContain('点名这群人会怎么办')
    expect(user).toContain('「可能影响」')
    expect(user).toContain('ETH 合约短线客')
    expect(user).toContain('关注')
  })

  it('正文缺失时三级兜底写进同一题面；不缺正文时用户题面不出现 web_fetch/web_search', () => {
    const missing = newsSingleShotUserMessage({
      ...promptInput, bodyMissing: true, itemId: 'item-1',
      newsUrl: 'https://example.com/news/1'
    })
    expect(missing).toContain('这次只有标题、没有正文')
    expect(missing).toContain('web_fetch')
    expect(missing).toContain('web_search')
    expect(missing).toContain('一次运行最多搜 1 次')
    expect(missing).toContain('仅据标题')
    const normal = newsSingleShotUserMessage(promptInput)
    expect(normal).not.toContain('web_fetch')
    expect(normal).not.toContain('web_search')
  })

  it('历史背景/关注方向/交接池与候选都进同一题面；没有候选时明写 relatedReleaseKey 必须留空', () => {
    const user = newsSingleShotUserMessage({
      ...promptInput,
      historyBackground: '【历史背景】同一事件此前报道过 3 次',
      interestTopics: ['BTC', 'ETF'],
      releaseCandidates: [{ releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-09T01:30:00.000Z' }]
    })
    expect(user).toContain('同一事件此前报道过 3 次')
    expect(user).toContain('你关注的方向：BTC；ETF')
    expect(user).toContain('关注相关度 interestRelevance：0..10 的整数')
    expect(user).toContain('us-cpi|2026-12：CPI')
    expect(user).toContain('NVDA')
    const without = newsSingleShotUserMessage(promptInput)
    expect(without).toContain('可关联的宏观发布：无（relatedReleaseKey 必须留空）')
  })

  it('评分锚点沿用同一份：13 类闭集与类锚点都在 system 里', () => {
    const system = newsSingleShotSystemMessage({ ...promptInput, existingEventKind: 'exploit' })
    for (const kind of ['exploit', 'policy', 'etf-flow']) expect(system).toContain(`${kind} = `)
    expect(newsSingleShotMagnitudeGuide('exploit')).toContain('这一类的「重大」')
  })
})

describe('单次对象的解析与助手（只查形状）', () => {
  it('JSON 解析：允许一层代码围栏；非 JSON/非对象返回具名原因', () => {
    expect(parseSingleShotJson('```json\n{"a":1}\n```')).toEqual({ ok: true, value: { a: 1 } })
    expect(parseSingleShotJson('```\n{"a":1}\n```').ok).toBe(true)
    expect(parseSingleShotJson('not-json')).toEqual({ ok: false, reason: 'invalid-json' })
    expect(parseSingleShotJson('[]')).toEqual({ ok: false, reason: 'not-object' })
    expect(parseSingleShotJson('"text"')).toEqual({ ok: false, reason: 'not-object' })
  })

  it('评分对象：S1–S5 缺/越界 → 缺陷路径；合法 → synthesizeMagnitudeOf 一处算分', () => {
    const ok = readSingleShotScore({ score: { ...SCORE, s1Reason: '金额', systemic: true, sensitivity: 'HIGH' } })
    expect(ok).toMatchObject({
      state: 'ok', score: 22, magnitudeValue: 6,
      magnitude: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, score: 22, magnitude: 6, s1Reason: '金额', systemic: true, sensitivity: 'high' }
    })
    expect(readSingleShotScore({ score: { s2: 2, s3: 1, s4: 1, s5: 2 } })).toMatchObject({
      state: 'defect', container: false, missingItems: ['s1'], defects: ['score.s1']
    })
    expect(readSingleShotScore({ score: { ...SCORE, s1: 9 } })).toMatchObject({
      state: 'defect', container: false, missingItems: ['s1']
    })
    expect(readSingleShotScore({ score: 'x' })).toMatchObject({ state: 'defect', container: true })
  })

  it('readings：letter→evidenceRefId、effect 闭集；单条坏只丢该条记 ignored；readingsNote 可兜底', () => {
    const read = readSingleShotReadings({
      readings: [
        { letter: 'a', effect: 'supports', reason: '有效 A' },
        { letter: 'B', effect: 'contradicts', reason: '有效 B' },
        { letter: 'Z', effect: 'supports', reason: '编号不在清单' },
        { letter: 'A', effect: 'yes', reason: 'effect 越界' }
      ]
    }, options)
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.checks).toEqual([
      { evidenceRefId: 'ev-a', effect: 'supports', statement: '有效 A' },
      { evidenceRefId: 'ev-b', effect: 'contradicts', statement: '有效 B' }
    ])
    expect(read.contradiction).toBe(true)
    expect(read.changeText).toBe('印证：有效 A；否证：有效 B')
    expect(read.ignoredLetters).toContain('Z')
    const note = readSingleShotReadings({ readings: [], readingsNote: '都不沾——这轮没有可对照的读数' }, options)
    expect(note).toMatchObject({ state: 'ok', checks: [], contradiction: false, changeText: '都不沾——这轮没有可对照的读数' })
    expect(readSingleShotReadings({ readings: [], readingsNote: '   ' }, options)).toMatchObject({ state: 'defect', container: false })
    expect(readSingleShotReadings({ readings: 'x' }, options)).toMatchObject({ state: 'defect', container: true })
  })

  it('受众对象复用既有三小项形状处理：cared 12 字/去尾「的」，缺省或「无」记缺席', () => {
    expect(singleShotAudienceOf({ audience: { cared: '做 ETH 合约的短线交易者', harmed: '无', benefited: '做市商，价差扩大' } })).toEqual({
      groups: { cared: '做 ETH 合约的短线交易者', benefited: '做市商，价差扩大' },
      audienceText: '做 ETH 合约的短线交易者'
    })
    expect(singleShotAudienceOf({ audience: '不是对象' }).groups).toEqual({})
    const long = '做 ETH 合约还盯着资金费率和爆仓风险的短线交易者'
    const result = singleShotAudienceOf({ audience: { cared: long } })
    expect([...result.groups.cared!].filter(character => character !== ' ')).toHaveLength(newsAudiencePolicy.maximumCharacters)
    expect(resolveNewsAudienceText(undefined, '   ')).toBeUndefined()
  })

  it('深评：未达档忽略模型值强制 false；达档缺/坏缺席；transfer=true 保留原话不改写', () => {
    expect(singleShotDeepReviewOf({ deepReview: { transfer: true, reason: '是' } }, 22)).toEqual({ transfer: false })
    expect(singleShotDeepReviewOf({}, 33)).toBeUndefined()
    expect(singleShotDeepReviewOf({ deepReview: { transfer: 'yes' } }, 33)).toBeUndefined()
    expect(singleShotDeepReviewOf({ deepReview: { transfer: false, reason: 'ignored' } }, 33)).toEqual({ transfer: false })
    expect(singleShotDeepReviewOf({ deepReview: { transfer: true } }, 33)).toEqual({ transfer: true })
    expect(singleShotDeepReviewOf({ deepReview: { transfer: true, reason: '很长'.repeat(40) } }, 33))
      .toEqual({ transfer: true, reason: '很长'.repeat(40) })
  })

})
