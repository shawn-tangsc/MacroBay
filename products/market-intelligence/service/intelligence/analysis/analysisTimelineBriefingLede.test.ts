import { describe, expect, it, vi } from 'vitest'

import type { DailyBriefingStoredEdition } from '../daily-briefing/dailyBriefingServiceContracts'
import type { DailyBriefingPeriodRun } from '../daily-briefing/dailyBriefingServiceContracts'
import { readBriefingTimeline } from '../daily-briefing/dailyBriefingTimelineProjection'
import { rendererBriefingEntryOf } from './analysisTimelineBriefing'

/**
 * 时间轴日报行的那一句导读（用户 2026-12-04：只有身份和时刻不够）。
 *
 * 导读是那一版正文的第一句（`document.lede.text`），**只读**：它从版次行读出来、原样进那一行，
 * 分析行与渲染层都不再算一遍。
 *
 * 反向：把投影里那句 `lede` 摘掉即红（下面第一条），把 `rendererBriefingEntryOf` 里的
 * `safeExcerpt` 换回 `null` 即红（下面最后一条）。
 */
const run = (overrides: Partial<DailyBriefingPeriodRun> = {}): DailyBriefingPeriodRun => ({
  date: '2026-12-04', periodId: 'default', locale: 'zh-CN', expectedLocales: ['zh-CN'],
  primaryRequested: 'zh-CN', primaryUsed: 'zh-CN', snapshotId: 's', snapshotHash: 'h',
  contentVersion: 1, writingRounds: 1, direction: 'bearish', editionRows: [],
  state: 'published', startedAt: '2026-12-04T12:00:00.000Z', finishedAt: '2026-12-04T12:02:38.000Z',
  ...overrides
})

const edition = (overrides: Partial<DailyBriefingStoredEdition> = {}): DailyBriefingStoredEdition => ({
  date: '2026-12-04', periodId: 'default', locale: 'zh-CN',
  generatedAt: '2026-12-04T12:02:38.000Z',
  windowStart: '2026-12-03T12:00:00.000Z', windowEnd: '2026-12-04T12:00:00.000Z',
  document: { lede: { source: 'editor', text: 'OpenAI 营收未达预期，全球科技股抛售。', generatedAt: '2026-12-04T12:02:38.000Z' } } as unknown as DailyBriefingStoredEdition['document'],
  ...overrides
})

const ports = (
  editions: readonly DailyBriefingStoredEdition[] | undefined,
  runs: readonly DailyBriefingPeriodRun[] = [run()]
) => ({
  listPeriodRuns: vi.fn(async () => runs),
  listAttempts: vi.fn(async () => []),
  ...(editions === undefined ? {} : { list: vi.fn(async () => editions) })
})

describe('时间轴日报行的导读', () => {
  it('carries the edition’s lede onto the row, and from there into the row view', async () => {
    const result = await readBriefingTimeline(ports([edition()]), { from: '2026-11-20', to: '2026-12-04' })
    if (result.state !== 'available') return expect.fail('expected available')
    expect(result.rows[0]?.lede).toBe('OpenAI 营收未达预期，全球科技股抛售。')
    // 同一句话原样进渲染那一行（渲染层不改写编辑写的那句话）。
    expect(rendererBriefingEntryOf(result.rows[0]!).safeExcerpt).toBe('OpenAI 营收未达预期，全球科技股抛售。')
  })

  it('reads each language once for the whole range, not once per period', async () => {
    const reading = ports([edition()], [
      run({ date: '2026-12-04' }),
      run({ date: '2026-12-03', finishedAt: '2026-12-03T12:02:00.000Z' })
    ])
    await readBriefingTimeline(reading, { from: '2026-11-20', to: '2026-12-04' })
    expect(reading.list).toHaveBeenCalledTimes(1)
  })

  it('gives no lede for a failed period, and no lede at all when the editions cannot be read', async () => {
    const failed = await readBriefingTimeline(ports([edition()], [run({ state: 'failed', finishedAt: '2026-12-04T12:02:00.000Z' })]), { from: '2026-11-20', to: '2026-12-04' })
    if (failed.state !== 'available') return expect.fail('expected available')
    // 失败行只放具名原因：没有正文，也就没有导读。
    expect(failed.rows[0]).not.toHaveProperty('lede')

    const unreadable = await readBriefingTimeline({
      listPeriodRuns: vi.fn(async () => [run()]),
      listAttempts: vi.fn(async () => []),
      list: vi.fn(async () => { throw new Error('edition table unreadable') })
    }, { from: '2026-11-20', to: '2026-12-04' })
    if (unreadable.state !== 'available') return expect.fail('expected available')
    // 导读读不到不是「这一天没有日报」：那一行照旧在，只是少一行字。
    expect(unreadable.rows).toHaveLength(1)
    expect(unreadable.rows[0]).not.toHaveProperty('lede')
  })

  it('leaves an empty lede empty instead of drawing a placeholder', async () => {
    const empty = edition({ document: { lede: { source: 'template', text: '   ', generatedAt: '2026-12-04T12:02:38.000Z' } } as unknown as DailyBriefingStoredEdition['document'] })
    const result = await readBriefingTimeline(ports([empty]), { from: '2026-11-20', to: '2026-12-04' })
    if (result.state !== 'available') return expect.fail('expected available')
    expect(result.rows[0]).not.toHaveProperty('lede')
    expect(rendererBriefingEntryOf(result.rows[0]!).safeExcerpt).toBeNull()
  })
})
