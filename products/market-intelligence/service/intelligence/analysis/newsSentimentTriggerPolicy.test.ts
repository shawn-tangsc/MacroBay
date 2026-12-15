import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { isSignalTriggerKey } from './analysisTriggerSourcePolicy'
import { analysisModuleGates } from './analysisModuleGates'
import { queuedReasonCodeOf } from '../jobs/requestSignalAnalysis'
import {
  decideNewsSentimentEscalation,
  decideNewsSentimentTrigger,
  newsSentimentDedupeKey,
  newsSentimentEligible,
  newsSentimentEscalationTriggerKey,
  newsSentimentTriggerKey,
  type NewsSentimentEscalationRow,
  type NewsSentimentTriggerInput
} from './newsSentimentTriggerPolicy'

/**
 * 重点舆情自动触发的四道闸 + 冷启动闸（用户 2026-11-27）。
 *
 * 每条用例对应一个**会真的发生**的处境，不是分支覆盖率：规则兜底、强度不够、挑不出实体、
 * 旧闻、打开那一刻的积压。这些判错任何一条，代价都是「花一次模型调用产出一份没人能复核的
 * 结论」或者「一条该跑的新闻没跑」。
 */
const asOf = '2026-11-27T08:00:00.000Z'
const enabledAt = '2026-11-27T00:00:00.000Z'

/**
 * 夹具：`magnitude` 是展示档（1–10），闸门读的是**清单总分 score**（2026-12-15 起阈值单位）。
 * 这里按折算公式反推一个最小合规分数，只为让夹具读起来还是「8 档」那种直觉。
 */
const SCORE_BY_MAGNITUDE: Record<number, number> = { 1: 1, 2: 2, 3: 8, 4: 12, 5: 15, 6: 17, 7: 18, 8: 20, 9: 27, 10: 30 }
const grade = (magnitude: number, sensitivity: 'high' | 'medium' | 'low' = 'high') => ({
  impactGrade: { score: SCORE_BY_MAGNITUDE[magnitude], magnitude, systemic: true, sensitivity }
})

const strong: NewsSentimentTriggerInput = {
  engine: 'model',
  ...grade(8),
  storyKey: 'story:2026-11-27:item-rss:guid:614afcd7',
  publishedAt: '2026-11-27T07:30:00.000Z'
}

const decide = (record: Partial<NewsSentimentTriggerInput>, enabled = enabledAt) =>
  decideNewsSentimentTrigger({ record: { ...strong, ...record }, asOf, enabledAt: enabled })

describe('decideNewsSentimentTrigger', () => {
  it('runs for a model-judged, mid-or-stronger, keyed, fresh story', () => {
    expect(decide({})).toEqual({
      decision: 'queued',
      triggerKey: 'signal.news-sentiment.strong-story',
      storyKey: 'story:2026-11-27:item-rss:guid:614afcd7',
      reasonCode: 'sentiment-story-strong'
    })
    // 触发键必须是冻结入口认的那一族：模块信号键形 `signal.<moduleId>.<ruleId>`。
    // 这一条是跨文件判据——键形改了，这里先红，而不是等到运行时抛 `analysis-trigger-key-unregistered`。
    expect(isSignalTriggerKey(newsSentimentTriggerKey)).toBe(true)
  })

  it('refuses a rules-engine verdict outright: a fallback may be shown, never queued', () => {
    // 用户 2026-11 定：模型不可用时可退回规则，但规则判定不得触发推送/分析。
    // 这道闸在 2026-12-07 退役规则引擎时被删掉过（理由误写成「读取侧只给模型判定」），
    // 2026-12-13 一条 `engine: 'rules'` 的判定就这样排进了分析——显示口径不是准入判据。
    expect(decide({ engine: 'rules' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-rules-engine' })
    // 它排在 deep_read 与档位之前：哪怕规则行看起来「又强又值得深读」，也先被这一道拦掉。
    expect(decide({ engine: 'rules', ...grade(10), deepRead: 'yes' }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-rules-engine' })
  })

  it('量级以进列表门槛为界：3 进、2 不进；阈值不在本文件里写死', () => {
    expect(decide({ ...grade(3), storyKey: 'story:2026-11-27:item-rss:guid:aa12' }).decision).toBe('queued')
    expect(decide({ ...grade(2) })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-below-magnitude' })
  })

  it('量级缺席（含只有老 strength 的行）不自动分析：不回落 strength', () => {
    // 旧口径的 strength 三档已作废；只有它、没有 impactGrade 的行一律按「不知道」拒。
    expect(decide({ impactGrade: undefined })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-magnitude-absent' })
    expect(decide({ impactGrade: {} })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-magnitude-absent' })
    const legacyStrengthOnly = { ...strong, impactGrade: undefined, strength: 5 } as unknown as Partial<NewsSentimentTriggerInput>
    expect(decide(legacyStrengthOnly)).toEqual({ decision: 'skipped', reasonCode: 'sentiment-magnitude-absent' })
  })

  it('refuses a story it cannot merge: no story key means no "judged once"', () => {
    expect(decide({ storyKey: undefined })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-story-key' })
    expect(decide({ storyKey: '' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-story-key' })
  })

  it('catches up at most the last 3 hours: 2.5h still queued, 3.5h is stale', () => {
    // 用户 2026-12-02：「补跑，最多只补跑3个小时内没跑成功的高重要性的」。
    // asOf 是 2026-11-27T08:00:00Z（夹具），冷启动基准放到窗口之前，这一组只看补跑窗口。
    const longEnabled = '2026-11-25T00:00:00.000Z'
    // 发布 2.5 小时前 → 补；恰好 3 小时 → 补（边界不算过期）；3.5 小时前 → 不补，且给具名原因。
    expect(decide({ publishedAt: '2026-11-27T05:30:00.000Z' }, longEnabled).decision).toBe('queued')
    expect(decide({ publishedAt: '2026-11-27T05:00:00.000Z' }, longEnabled).decision).toBe('queued')
    expect(decide({ publishedAt: '2026-11-27T04:30:00.000Z' }, longEnabled)).toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
  })

  it('never runs an item published before automatic analysis was switched on', () => {
    // 冷启动闸：打开那一刻窗口里积压的旧闻，一条都不许跑。
    // 补跑窗口收到 3 小时之后，这里要用**窗口内**但早于启用时刻的一条（自定义启用时刻），
    // 否则先被时新闸判 stale，测不到冷启动这道闸。
    expect(decide({ publishedAt: '2026-11-27T06:00:00.000Z' }, '2026-11-27T07:00:00.000Z'))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    // 没有启用时刻就当没启用：宁可一条都不跑。
    expect(decideNewsSentimentTrigger({ record: strong, asOf, enabledAt: undefined }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decide({}, '昨天')).toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
  })

  it('refuses a time it cannot read instead of guessing one', () => {
    expect(decide({ publishedAt: '2026-11-27 07:30' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-invalid-time' })
  })

})

describe('判定链守卫：不再出现已作废的三档', () => {
  it('触发闸文件里没有 tierOf / minimumTier / 字面 3、7、9', () => {
    const source = readFileSync(join(__dirname, 'newsSentimentTriggerPolicy.ts'), 'utf8')
    expect(source).not.toContain('tierOf')
    expect(source).not.toContain('minimumTier')
    // 阈值只许在 magnitude 那一处：这里连比较字面量都不许出现。
    expect(source).not.toMatch(/>=\s*[379]\b/u)
  })
})

describe('deep_read 升级闸（用户 2026-12-09）', () => {
  it('lets the story through when the local model says it is worth a deep read, even at low magnitude', () => {
    // 量级衡量的是「对市场冲击多大」，值不值得再花一次申猴是另一件事：模型说值得，就不再看量级。
    expect(decide({ deepRead: 'yes', ...grade(1) }).decision).toBe('queued')
    expect(decide({ deepRead: 'yes', ...grade(2) }).decision).toBe('queued')
  })

  it('refuses a story the local model declined, even at magnitude 10', () => {
    expect(decide({ deepRead: 'no', ...grade(10) })).toEqual({ decision: 'skipped', reasonCode: 'deep-read-declined' })
  })

  it('falls back to the magnitude gate when the model did not answer', () => {
    // 「没判」不是「判了不值得」：答不出来不许静默少分析一条强新闻。
    expect(decide({ deepRead: 'unanswered', ...grade(9) }).decision).toBe('queued')
    expect(decide({ deepRead: 'unanswered', ...grade(2) })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-below-magnitude' })
  })

  it('keeps the four other gates when the model says worth it', () => {
    expect(decide({ deepRead: 'yes', storyKey: undefined })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-story-key' })
    expect(decide({ deepRead: 'yes', publishedAt: '2026-11-27T03:00:00.000Z' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
    // 冷启动：基线晚于发布时刻（07:45 才启用，这条 07:30 发的），仍在时新窗内，只有冷启动这一条挡得住。
    expect(decide({ deepRead: 'yes' }, '2026-11-27T07:45:00.000Z')).toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decide({ deepRead: 'yes', publishedAt: '2026-11-27 07:30' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-invalid-time' })
    // 没有启用时刻 = 还没打开：一条都不跑（`decide` 的默认参数会把它换成 enabledAt，所以这里直接调）。
    expect(decideNewsSentimentTrigger({
      record: { ...strong, deepRead: 'yes' }, asOf, enabledAt: undefined
    }).decision).toBe('skipped')
  })
})

describe('newsSentimentEligible', () => {
  it('自动分析只覆盖「值得一读」那一批：量级 3 起（用户 2026-12-13）', () => {
    // 两道闸各管一件事：自动分析看进列表门槛（≥3），推送再收窄到 ≥7 且 high。
    expect(decide({ ...grade(3), storyKey: 'story:2026-11-27:item-rss:guid:aa13' }).decision).toBe('queued')
    expect(decide({ ...grade(2) })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-below-magnitude' })
  })

  it('量级逐个比对：触发闸与合成判据共用一条边界', () => {
    // 触发侧按「谁没过」给原因码，合成判据只回答布尔。两者必须逐档等价——
    // 谁在这里悄悄改了门槛（比如把进列表从 3 改成 4），这一组立刻红，而不是等两处分叉后没人发现。
    for (const magnitude of [0, 1, 2, 3, 4, 6, 7, 8, 10]) {
      const record: NewsSentimentTriggerInput = { ...strong, ...grade(magnitude), storyKey: `story:2026-11-27:item-rss:guid:m${magnitude}` }
      expect(decideNewsSentimentTrigger({ record, asOf, enabledAt }).decision === 'queued').toBe(newsSentimentEligible(record))
    }
    // 另外两件也一起比：规则兜底、没有归并键。
    expect(newsSentimentEligible({ ...strong, engine: 'rules' })).toBe(false)
    expect(newsSentimentEligible({ ...strong, storyKey: undefined })).toBe(false)
    expect(newsSentimentEligible({ ...strong, storyKey: '   ' })).toBe(false)
    // 空白键两边都算「没有键」：判据与契约对同一件事给同一个答案。
    expect(decide({ storyKey: '   ' })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-story-key' })
    expect(newsSentimentDedupeKey({ ...strong, storyKey: '   ' })).toBeUndefined()
  })
})

describe('newsSentimentDedupeKey', () => {
  it('dedupes on the story, not on the item: re-scoring one story must not run it twice', () => {
    expect(newsSentimentDedupeKey(strong)).toBe('story:2026-11-27:item-rss:guid:614afcd7')
    // 同一条新闻重新评分换了 itemId，归并键不变——去重键也不许变。
    expect(newsSentimentDedupeKey({ ...strong, publishedAt: '2026-11-27T07:31:00.000Z' })).toBe('story:2026-11-27:item-rss:guid:614afcd7')
    expect(newsSentimentDedupeKey({ ...strong, storyKey: undefined })).toBeUndefined()
  })
})

/**
 * 第二条升级路径（用户 2026-12-10：正文缺失直接升申猴）。
 *
 * 与上面那条链的关键区别：这里**没有判定行**（评分侧故意不写），所以既没有 `deep_read` 也没有
 * 极性强度。去重按条目（Chief 拍 A），时新与冷启动照旧——不因为「没正文」就绕过时新。
 */
describe('decideNewsSentimentEscalation', () => {
  const row = (overrides: Partial<NewsSentimentEscalationRow> = {}): NewsSentimentEscalationRow => ({
    itemId: 'item-rss:guid:abc',
    publishedAt: '2026-11-27T07:30:00.000Z',
    createdAt: '2026-11-27T07:40:00.000Z',
    ...overrides
  })

  it('queues a pending row whose story is still fresh, keyed by item', () => {
    expect(decideNewsSentimentEscalation({ row: row(), asOf, enabledAt })).toEqual({
      decision: 'queued',
      triggerKey: 'signal.news-sentiment.body-missing',
      dedupeKey: 'item:item-rss:guid:abc',
      reasonCode: 'escalated-body-missing',
      freshness: 'fresh'
    })
  })

  it('refuses a row older than the freshness window — a missing body is not a reason to skip the window', () => {
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: '2026-11-27T02:00:00.000Z' }), asOf, enabledAt }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
  })

  it('lets a row with no readable publication time through, and says so', () => {
    // 拿不到时间不许把一条真该升级的条目永久锁死；但也不许拿 createdAt 冒充发布日期。
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: undefined }), asOf, enabledAt }))
      .toMatchObject({ decision: 'queued', freshness: 'time-unknown' })
    expect(decideNewsSentimentEscalation({ row: row({ publishedAt: '2026-11-27 07:30' }), asOf, enabledAt }))
      .toMatchObject({ decision: 'queued', freshness: 'time-unknown' })
  })

  it('refuses rows written before automatic analysis was switched on', () => {
    expect(decideNewsSentimentEscalation({
      row: row({ publishedAt: '2026-11-27T07:30:00.000Z', createdAt: '2026-11-26T00:00:00.000Z' }), asOf, enabledAt
    })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
    expect(decideNewsSentimentEscalation({ row: row(), asOf, enabledAt: undefined }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
  })

  it('keeps the escalation rule on its own trigger key', () => {
    expect(newsSentimentEscalationTriggerKey).toBe('signal.news-sentiment.body-missing')
    expect(isSignalTriggerKey(newsSentimentEscalationTriggerKey)).toBe(true)
    // 与深读那条链不同键：账本里「模型判值得深读」和「我们没拿到正文」必须是两件事。
    expect(newsSentimentEscalationTriggerKey).not.toBe(newsSentimentTriggerKey)
  })

  it('judges the escalation row at the gate, so refusals land in the ledger too', () => {
    // 这条链上没有判定行（评分侧不写），闸门要判时新就只能读升级行本身。
    const fresh = { itemId: 'item-1', publishedAt: '2026-11-27T07:30:00.000Z', createdAt: '2026-11-27T07:40:00.000Z' }
    expect(analysisModuleGates['news-sentiment']({
      triggerKey: newsSentimentEscalationTriggerKey, asOf, eventGroupId: 'group-1', escalation: fresh, newsEnabledAt: enabledAt
    })).toEqual({ decision: 'queued' })
    // 超窗：闸门给出具名码，账本行因此存在（不是「没走到」）。
    expect(analysisModuleGates['news-sentiment']({
      triggerKey: newsSentimentEscalationTriggerKey, asOf, eventGroupId: 'group-1',
      escalation: { ...fresh, publishedAt: '2026-11-27T02:00:00.000Z' }, newsEnabledAt: enabledAt
    })).toEqual({ decision: 'skipped', reasonCode: 'sentiment-stale' })
    // 账本原因码：读者与复盘要能看出「这次不是模型说值得深读，而是我们没拿到正文」。
    expect(queuedReasonCodeOf({ moduleId: 'news-sentiment', ruleId: 'body-missing', severity: 'high' }))
      .toBe('escalated-body-missing')
  })
})