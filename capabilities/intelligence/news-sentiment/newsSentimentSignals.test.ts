import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentSignalQuery } from './newsSentimentSignals'

/**
 * 舆情这条腿：把新新闻说成模块信号（2026-12-16 起每条新新闻都交给申猴）。
 *
 * 钉的是：模型判定且未过期的新新闻都出信号、去重键优先归并键（没有则条目 id）、
 * 严重度仍读量级（只影响推送档）、以及「读不到」不许变成「市场很安静」。
 */
const asOf = '2026-11-27T08:00:00.000Z'
const baseline = '2026-11-27T00:00:00.000Z'

const record = (overrides: Record<string, unknown> = {}) => ({
  itemId: 'item-rss:guid:614afcd7',
  sourceId: 'coindesk-rss',
  publishedAt: '2026-11-27T07:30:00.000Z',
  scoredAt: '2026-11-27T07:31:00.000Z',
  engine: 'model' as const,
  strength: 4,
  // 触发闸 2026-12-13 起判 GDELT 量级（`entersList`：≥3 才进列表）；没有量级＝不知道，不排。
  impactGrade: { score: 26, magnitude: 7, sensitivity: 'high' },
  storyKey: 'story:2026-11-27:item-rss:guid:614afcd7',
  ...overrides
})

const query = (records: readonly unknown[], enabledAt: string | undefined = baseline) =>
  createNewsSentimentSignalQuery({
    readRecent: () => records as never,
    readBaseline: () => enabledAt
  })

describe('createNewsSentimentSignalQuery', () => {
  it('turns a strong, keyed, fresh story into one signal-shaped entry', async () => {
    const entries = await query([record()]).query({ asOf })
    expect(entries).toHaveLength(1)
    const signal = entries[0]!.signal
    // 契约校验（`isModuleSignal`）留在产品侧：它的白名单是 `moduleSignalPolicy.modules`，属产品口径。
    // 这里钉共享形状的必填项，缺一项同样会在挂载点被静默丢掉。
    expect(signal.version).toBe('1')
    expect(signal.cadence).toBeTruthy()
    expect(signal.values).toBeTypeOf('object')
    expect(signal).toMatchObject({
      moduleId: 'news-sentiment',
      ruleId: 'strong-story',
      asset: null,
      severity: 'high',
      observedAt: '2026-11-27T07:30:00.000Z',
      // 去重键是归并键，不是条目 id：同一条新闻重新评分换了 itemId，讲的是同一件事。
      dedupeKey: 'story:2026-11-27:item-rss:guid:614afcd7',
      readiness: 'available'
    })
    // 24 小时窗口按 15 分钟桶算：96 桶，不写第二份数字。
    expect(entries[0]!.window).toMatchObject({ unit: 'buckets', amount: 12, bucketMs: 15 * 60 * 1_000 })
  })

  it('reads the severity from the GDELT magnitude, not from the retired score', async () => {
    // 严重度按「够不够推手机」那一档（`deservesPush`：清单总分 ≥24 且 sensitivity 为高或中）。
    expect((await query([record({ impactGrade: { score: 26, magnitude: 7, sensitivity: 'high' } })]).query({ asOf }))[0]!.signal.severity).toBe('high')
    expect((await query([record({ impactGrade: { score: 26, magnitude: 7, sensitivity: 'medium' } })]).query({ asOf }))[0]!.signal.severity).toBe('high')
    // 量级 6 是「一般」档：仍进列表（≥3），但够不上推手机 → medium。
    expect((await query([record({ impactGrade: { score: 17, magnitude: 6, sensitivity: 'high' } })]).query({ asOf }))[0]!.signal.severity).toBe('medium')
    // 量级够但市场无感（低敏感度）：也不到 high。
    expect((await query([record({ impactGrade: { score: 26, magnitude: 7, sensitivity: 'low' } })]).query({ asOf }))[0]!.signal.severity).toBe('medium')
    // 量级缺席 → 仍然出信号（量级不再是准入门槛），严重度 medium。
    const missingGrade = await query([record({ impactGrade: undefined })]).query({ asOf })
    expect(missingGrade).toHaveLength(1)
    expect(missingGrade[0]!.signal.severity).toBe('medium')
    // 证据行：入队信号带量级数字（强度停写后不再保证有值，靠 magnitude 过形状校验）。
    expect((await query([record({ impactGrade: { score: 26, magnitude: 7, sensitivity: 'high' } })]).query({ asOf }))[0]!.signal.values)
      .toMatchObject({ magnitude: 7 })
  })

  it('不再用量级/归并键筛内容；冷启动与时新由模块闸判并落 skipped 账本（静默转显式）', async () => {
    // 量级低也照样出信号（严重度 medium）。
    const low = await query([record({ impactGrade: { score: 2, magnitude: 2 } })]).query({ asOf })
    expect(low).toHaveLength(1)
    expect(low[0]!.signal.severity).toBe('medium')
    // 规则兜底不触发分析。
    expect(await query([record({ engine: 'rules' })]).query({ asOf })).toHaveLength(0)
    // 没有归并键：用条目级去重键，仍然出信号。
    const noStoryKey = await query([record({ storyKey: undefined })]).query({ asOf })
    expect(noStoryKey).toHaveLength(1)
    expect(noStoryKey[0]!.signal.dedupeKey).toBe('item:item-rss:guid:614afcd7')
    // 静默转显式（r57 P0）：没有基线/超窗也照样出信号，交给模块闸拒绝并写 skipped 账本行，
    // 不再在生产者里提前丢掉（否则有准入行、无账本、无终态）。
    const noBaseline = createNewsSentimentSignalQuery({ readRecent: () => [record()] as never, readBaseline: () => undefined })
    const cold = await noBaseline.query({ asOf })
    expect(cold).toHaveLength(1)
    expect(cold[0]!.signal.dedupeKey).toBe('story:2026-11-27:item-rss:guid:614afcd7')
    const stale = await query([record({ publishedAt: '2026-11-25T07:30:00.000Z' })]).query({ asOf })
    expect(stale).toHaveLength(1)
  })

  it('reports a capped read instead of pretending it read everything', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const many = Array.from({ length: 500 }, (_unused, index) => record({
      itemId: `item-${index}`,
      publishedAt: '2026-11-27T07:30:00.000Z',
      storyKey: `story:2026-11-27:item-${index}`
    }))
    const entries = await query(many).query({ asOf })
    // 按已读到的照常判，但「没读全」必须说出来。
    expect(entries.length).toBeGreaterThan(0)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('omits the retired strength from the summary instead of printing 强度 undefined/5', async () => {
    const entries = await query([record({ strength: undefined })]).query({ asOf })
    expect(entries).toHaveLength(1)
    expect(entries[0]!.signal.subjectSummary).toBe('中性')
    expect(entries[0]!.signal.subjectSummary).not.toContain('undefined')
  })

  it('lets a dead read throw, so it cannot look like a quiet market', async () => {
    const failing = createNewsSentimentSignalQuery({
      readRecent: () => { throw new Error('news-sentiment-unavailable') },
      readBaseline: () => baseline
    })
    await expect(failing.query({ asOf })).rejects.toThrow('news-sentiment-unavailable')
  })
})
