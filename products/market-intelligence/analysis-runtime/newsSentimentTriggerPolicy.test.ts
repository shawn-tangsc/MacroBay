import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { isSignalTriggerKey } from '../catalogs/analysisTriggerSourcePolicy'
import { configuredAnalysisModuleGates } from '@platform/ai/analysis-run/run/analysisModuleGates'
import '../catalogs/analysisSignificanceGate'
import type { ModuleGateInput } from '../catalogs/analysisSignificanceGate'
import { queuedReasonCodeOf as platformQueuedReasonCodeOf } from '@platform/ai/analysis-run/run/signalAnalysisRequest'
import { marketAnalysisSignalPolicy } from '../catalogs/analysisSignalPolicy'

function queuedReasonCodeOf(signal: Readonly<{ moduleId: string; ruleId: string; severity: string }>): string {
  return platformQueuedReasonCodeOf(signal, marketAnalysisSignalPolicy)
}
import {
  decideNewsSentimentEscalation,
  decideNewsSentimentTrigger,
  newsSentimentDedupeKey,
  newsSentimentEligible,
  newsSentimentEscalationTriggerKey,
  newsSentimentTriggerKey,
  type NewsSentimentEscalationRow,
  type NewsSentimentTriggerInput
} from '@capabilities/intelligence'

const analysisModuleGates = configuredAnalysisModuleGates<ModuleGateInput>()

/**
 * 重点舆情自动触发（2026-12-16 起：新新闻一条都不筛内容，只挡历史）。
 *
 * 本地小模型不再判「值不值得深读」，`deep_read`、量级、归并键都不再是准入门槛；
 * 保留的是「谁判的」（模型判定）、时新 3 小时与冷启动（历史不补跑）。
 */
const asOf = '2026-12-16T08:00:00.000Z'
const enabledAt = '2026-12-16T00:00:00.000Z'

const record: NewsSentimentTriggerInput = {
  engine: 'model',
  itemId: 'item-rss:guid:614afcd7',
  storyKey: 'story:2026-12-16:item-rss:guid:614afcd7',
  publishedAt: '2026-12-16T07:30:00.000Z'
}

const decide = (overrides: Partial<NewsSentimentTriggerInput> & Record<string, unknown> = {}, enabled = enabledAt) =>
  decideNewsSentimentTrigger({ record: { ...record, ...overrides }, asOf, enabledAt: enabled })

describe('decideNewsSentimentTrigger', () => {
  it('runs for a fresh model-judged news item', () => {
    expect(decide()).toEqual({
      decision: 'queued',
      triggerKey: 'signal.news-sentiment.strong-story',
      storyKey: 'story:2026-12-16:item-rss:guid:614afcd7',
      reasonCode: 'sentiment-story-strong'
    })
    // 触发键必须是冻结入口认的那一族：模块信号键形 `signal.<moduleId>.<ruleId>`。
    expect(isSignalTriggerKey(newsSentimentTriggerKey)).toBe(true)
  })

  it('refuses a rules-engine verdict outright: a fallback may be shown, never queued', () => {
    expect(decide({ engine: 'rules' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-rules-engine' })
  })

  it('不再看本地的 deep_read / 量级 / 归并键：来一条就交给申猴一条', () => {
    // 旧口径会被拦下的几种记录（本地答「否」、量级很低、量级缺席、挑不出实体），现在都放行。
    expect(decide({ deepRead: 'no' }).decision).toBe('queued')
    expect(decide({ impactGrade: { score: 2, magnitude: 2, systemic: false, sensitivity: 'low' } }).decision).toBe('queued')
    expect(decide({ impactGrade: undefined }).decision).toBe('queued')
    expect(decide({ storyKey: undefined })).toEqual({
      decision: 'queued',
      triggerKey: 'signal.news-sentiment.strong-story',
      storyKey: 'item:item-rss:guid:614afcd7',
      reasonCode: 'sentiment-story-strong'
    })
  })

  it('catches up at most the last 3 hours: 2.5h still queued, 3.5h is stale', () => {
    const longEnabled = '2026-12-14T00:00:00.000Z'
    expect(decide({ publishedAt: '2026-12-16T05:30:00.000Z' }, longEnabled).decision).toBe('queued')
    expect(decide({ publishedAt: '2026-12-16T05:00:00.000Z' }, longEnabled).decision).toBe('queued')
    expect(decide({ publishedAt: '2026-12-16T04:30:00.000Z' }, longEnabled)).toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
  })

  it('never runs an item published before automatic analysis was switched on (history is not backfilled)', () => {
    expect(decide({ publishedAt: '2026-12-16T06:00:00.000Z' }, '2026-12-16T07:00:00.000Z'))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decideNewsSentimentTrigger({ record, asOf, enabledAt: undefined }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decide({}, '昨天')).toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
  })

  it('refuses a time it cannot read instead of guessing one', () => {
    expect(decide({ publishedAt: '2026-12-16 07:30' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-invalid-time' })
  })
})

describe('判定链守卫：不再读取已作废的内容闸', () => {
  it('触发闸文件里没有 tierOf / minimumTier / deepRead / 字面 3、7、9', () => {
    const source = readFileSync(join(__dirname, '../../../capabilities/intelligence/news-sentiment/newsSentimentTriggerPolicy.ts'), 'utf8')
    expect(source).not.toContain('tierOf')
    expect(source).not.toContain('minimumTier')
    expect(source).not.toContain('deepRead')
    // 阈值只许在 magnitude 那一处：这里连比较字面量都不许出现。
    expect(source).not.toMatch(/>=\s*[379]\b/u)
  })
})

describe('newsSentimentEligible', () => {
  it('模型判定的条目一律合格；只有规则兜底不算', () => {
    expect(newsSentimentEligible(record)).toBe(true)
    expect(newsSentimentEligible({ ...record, engine: 'rules' })).toBe(false)
  })
})

describe('newsSentimentDedupeKey', () => {
  it('dedupes on the story when present, falling back to the item id', () => {
    expect(newsSentimentDedupeKey(record)).toBe('story:2026-12-16:item-rss:guid:614afcd7')
    expect(newsSentimentDedupeKey({ ...record, storyKey: undefined })).toBe('item:item-rss:guid:614afcd7')
    expect(newsSentimentDedupeKey({ ...record, storyKey: '   ' })).toBe('item:item-rss:guid:614afcd7')
  })
})

/**
 * 第二条升级路径（用户 2026-12-10：正文缺失直接升申猴）。
 *
 * 与上面那条链的关键区别：这里**没有判定行**（评分侧故意不写），所以没有极性/量级。
 * 去重按条目（Chief 拍 A），时新与冷启动照旧——不因为「没正文」就绕过时新。
 */
describe('decideNewsSentimentEscalation', () => {
  const row = (overrides: Partial<NewsSentimentEscalationRow> = {}): NewsSentimentEscalationRow => ({
    itemId: 'item-rss:guid:abc',
    publishedAt: '2026-11-27T07:30:00.000Z',
    createdAt: '2026-11-27T07:40:00.000Z',
    ...overrides
  })
  const escalationAsOf = '2026-11-27T08:00:00.000Z'
  const escalationEnabledAt = '2026-11-27T00:00:00.000Z'

  it('queues a pending row whose story is still fresh, keyed by item', () => {
    expect(decideNewsSentimentEscalation({ row: row(), asOf: escalationAsOf, enabledAt: escalationEnabledAt })).toEqual({
      decision: 'queued',
      triggerKey: 'signal.news-sentiment.body-missing',
      dedupeKey: 'item:item-rss:guid:abc',
      reasonCode: 'escalated-body-missing',
      freshness: 'fresh'
    })
  })

  it('refuses a row older than the freshness window — a missing body is not a reason to skip the window', () => {
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: '2026-11-27T02:00:00.000Z' }), asOf: escalationAsOf, enabledAt: escalationEnabledAt }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
  })

  it('lets a row with no readable publication time through, and says so', () => {
    // 拿不到时间不许把一条真该升级的条目永久锁死；但也不许拿 createdAt 冒充发布日期。
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: undefined }), asOf: escalationAsOf, enabledAt: escalationEnabledAt }))
      .toMatchObject({ decision: 'queued', freshness: 'time-unknown' })
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: '2026-11-27 07:30' }), asOf: escalationAsOf, enabledAt: escalationEnabledAt }))
      .toMatchObject({ decision: 'queued', freshness: 'time-unknown' })
  })

  it('refuses rows written before automatic analysis was switched on', () => {
    expect(decideNewsSentimentEscalation({
      row: row({ publishedAt: '2026-11-27T07:30:00.000Z', createdAt: '2026-11-26T00:00:00.000Z' }), asOf: escalationAsOf, enabledAt: escalationEnabledAt
    })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decideNewsSentimentEscalation({ row: row(), asOf: escalationAsOf, enabledAt: undefined }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
  })

  it('keeps the escalation rule on its own trigger key', () => {
    expect(newsSentimentEscalationTriggerKey).toBe('signal.news-sentiment.body-missing')
    expect(isSignalTriggerKey(newsSentimentEscalationTriggerKey)).toBe(true)
    // 与常规那条链不同键：账本里「模型判定通过」和「我们没拿到正文」必须是两件事。
    expect(newsSentimentEscalationTriggerKey).not.toBe(newsSentimentTriggerKey)
  })

  it('judges the escalation row at the gate, so refusals land in the ledger too', () => {
    // 这条链上没有判定行（评分侧不写），闸门要判时新就只能读升级行本身。
    const fresh = { itemId: 'item-1', publishedAt: '2026-11-27T07:30:00.000Z', createdAt: '2026-11-27T07:40:00.000Z' }
    expect(analysisModuleGates['news-sentiment']({
      triggerKey: newsSentimentEscalationTriggerKey, asOf: escalationAsOf, eventGroupId: 'group-1', escalation: fresh, newsEnabledAt: escalationEnabledAt
    })).toEqual({ decision: 'queued' })
    // 超窗：闸门给出具名码，账本行因此存在（不是「没走到」）。
    expect(analysisModuleGates['news-sentiment']({
      triggerKey: newsSentimentEscalationTriggerKey, asOf: escalationAsOf, eventGroupId: 'group-1',
      escalation: { ...fresh, publishedAt: '2026-11-27T02:00:00.000Z' }, newsEnabledAt: escalationEnabledAt
    })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
    // 账本原因码：读者与复盘要能看出「这次不是模型判定通过，而是我们没拿到正文」。
    expect(queuedReasonCodeOf({ moduleId: 'news-sentiment', ruleId: 'body-missing', severity: 'high' }))
      .toBe('escalated-body-missing')
  })
})
