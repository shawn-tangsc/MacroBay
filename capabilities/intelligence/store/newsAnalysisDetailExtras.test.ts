import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { newsDetailExtractedOf, newsDetailTriggerOf as capabilityNewsDetailTriggerOf } from './newsAnalysisDetailExtras'

const RULE_NAMES = {
  'zh-CN': { rule: { 'strong-story': '强新闻' }, ruleUnnamed: '规则未记录' },
  'en-US': { rule: { 'strong-story': 'Strong news story' }, ruleUnnamed: 'Rule not recorded' }
} as const
const newsDetailTriggerOf = (database: DatabaseSync, runId: string, language: 'zh-CN' | 'en-US') =>
  capabilityNewsDetailTriggerOf(database, runId, language, RULE_NAMES)

/**
 * 详情页那两块「从已有事实拼出来」的东西（用户 2026-12-13）。
 *
 * 守四件能反向变红的事：
 * 1. 拆解块：事件类翻人话、实体与引句是数组（不拼串）、空值丢干净；
 * 2. **翻不过去的键整项不出**，绝不回落 `etf-flow` 这种内部码；
 * 3. 三项全缺 → 整块 `undefined`（调用方不画空块，不写「暂无」）；
 * 4. 触发依据只认这一行自己的账本证据：没有账本就整块缺席（手工/定时发起），缺量级只缺那一项。
 */

const T0 = '2026-12-13T00:00:00.000Z'

function seed(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_trigger_ledger (id text primary key, analysis_run_id text, decision text, evidence_json text, created_at text)')
  return database
}

/** 一条合法的 `queued` 账本证据（形状校验是「键不多不少」，所以这里按键集写全）。 */
function queuedEvidence(overrides?: Readonly<{ ruleId?: string; severity?: string; values?: Record<string, number> }>): string {
  return JSON.stringify({
    signalCount: 1,
    signals: [{
      moduleId: 'news-sentiment',
      ruleId: overrides?.ruleId ?? 'strong-story',
      asset: null,
      severity: overrides?.severity ?? 'high',
      observedAt: T0,
      window: { unit: 'buckets', amount: 1, bucketMs: 900_000, upperBoundMs: 900_000 },
      values: overrides?.values ?? { magnitude: 7 },
      dedupeKey: 'news:item-binance-square-news:1'
    }]
  })
}

describe('newsDetailExtractedOf：这条新闻拆出了什么', () => {
  it('三样齐：事件类翻成人话、实体与引句都是数组（不拼串）', () => {
    expect(newsDetailExtractedOf({ eventKind: 'exploit', entities: ['Hylo', 'Accretion'], quotes: ['Our assessment was wrong'] }, 'zh-CN')).toEqual({
      eventKind: '漏洞利用',
      entities: ['Hylo', 'Accretion'],
      quotes: ['Our assessment was wrong']
    })
  })

  it('翻不过去的事件类只缺这一项，不回落原始键', () => {
    const extracted = newsDetailExtractedOf({ eventKind: 'hearsay', entities: ['Hylo'] }, 'zh-CN')
    expect(extracted).toEqual({ entities: ['Hylo'] })
    expect(JSON.stringify(extracted)).not.toContain('hearsay')
  })

  it('空串与空白不算值：清洗后一条不剩就不写那个键', () => {
    expect(newsDetailExtractedOf({ entities: [' ', ''], quotes: ['  Our assessment was wrong  '] }, 'zh-CN')).toEqual({
      quotes: ['Our assessment was wrong']
    })
  })

  it('三样全缺 → 整块缺席（不画空块）', () => {
    expect(newsDetailExtractedOf(undefined, 'zh-CN')).toBeUndefined()
    expect(newsDetailExtractedOf({}, 'zh-CN')).toBeUndefined()
    expect(newsDetailExtractedOf({ eventKind: 'hearsay', entities: [], quotes: [] }, 'zh-CN')).toBeUndefined()
  })

  it('英文界面用英文字表，键仍是同一份闭集', () => {
    expect(newsDetailExtractedOf({ eventKind: 'etf-flow' }, 'en-US')).toEqual({ eventKind: 'ETF flow' })
  })
})

describe('newsDetailTriggerOf：这次是怎么被叫醒的', () => {
  it('账本那行给出信号人话名、严重度、当时量级', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-1', 'run-1', 'queued', queuedEvidence(), T0)
    expect(newsDetailTriggerOf(database, 'run-1', 'zh-CN')).toEqual({ signal: '强新闻', severity: '高', magnitude: 7 })
  })

  it('没有账本行（手工/定时发起）→ 整块缺席，不拿触发原因那句倒推', () => {
    expect(newsDetailTriggerOf(seed(), 'run-manual', 'zh-CN')).toBeUndefined()
  })

  it('坏 JSON / 不是 queued 形状 → 整块缺席，不抛', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-1', 'run-1', 'queued', '{not json', T0)
    expect(newsDetailTriggerOf(database, 'run-1', 'zh-CN')).toBeUndefined()
    const skipped = seed()
    skipped.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-2', 'run-2', 'skipped', JSON.stringify({ severity: 'high', observedAt: T0, window: { unit: 'buckets', amount: 1, bucketMs: 900_000, upperBoundMs: 900_000 }, values: { magnitude: 9 } }), T0)
    expect(newsDetailTriggerOf(skipped, 'run-2', 'zh-CN')).toBeUndefined()
  })

  it('老行只有强度没有量级 → 严重度与信号照出，量级那个键不出现（不拿 0 顶）', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-1', 'run-1', 'queued', queuedEvidence({ severity: 'medium', values: { strength: 3 } }), T0)
    const trigger = newsDetailTriggerOf(database, 'run-1', 'zh-CN')
    expect(trigger).toEqual({ signal: '强新闻', severity: '中' })
    expect(JSON.stringify(trigger)).not.toContain('strength')
  })

  it('规则名查不到 → 只缺信号那一项，不回落规则 id', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-1', 'run-1', 'queued', queuedEvidence({ ruleId: 'unheard-of-rule' }), T0)
    const trigger = newsDetailTriggerOf(database, 'run-1', 'zh-CN')
    expect(trigger).toEqual({ severity: '高', magnitude: 7 })
    expect(JSON.stringify(trigger)).not.toContain('unheard-of-rule')
  })

  it('英文界面：信号名与严重度都翻成英文', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_trigger_ledger values (?,?,?,?,?)').run('led-1', 'run-1', 'queued', queuedEvidence(), T0)
    expect(newsDetailTriggerOf(database, 'run-1', 'en-US')).toEqual({ signal: 'Strong news story', severity: 'High', magnitude: 7 })
  })
})
