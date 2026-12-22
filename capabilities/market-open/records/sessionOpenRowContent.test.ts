import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { sessionOpenRowContent } from './sessionOpenRowContent'

/**
 * 只回答「这一跑有没有摘要行」的库替身：场次与排队时刻都不查库，这一支只喂摘要。
 * 用真库会把这条用例变成迁移用例，而这里要钉的是 payload 的内容判据。
 */
function databaseWith(summary?: Readonly<Record<string, unknown>>): DatabaseSync {
  return {
    exec: () => undefined,
    prepare: () => ({
      get: () => (summary === undefined ? undefined : { payload_json: JSON.stringify({ analysisSummary: summary }) })
    })
  } as unknown as DatabaseSync
}

const runOf = (triggerKey: string, queuedAt: string) => ({ runId: 'mi-ar-1', triggerKey, queuedAt })

describe('盘口成功行的 payload（酉鸡自己的那两格事实）', () => {
  it('场次从触发键推：三场闭集各对一格；认不出的键不猜场次', () => {
    expect(sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z'))?.payload?.session).toBe('asia')
    expect(sessionOpenRowContent(databaseWith(), runOf('schedule.europe.open', '2026-12-15T08:05:00.000Z'))?.payload?.session).toBe('europe')
    expect(sessionOpenRowContent(databaseWith(), runOf('schedule.us.open', '2026-12-14T16:05:00.000Z'))?.payload?.session).toBe('us')
    // 闭集外的键（手动重跑等）不归这三场：不写场次，也不编一个「未知」——这一行因此没有内容。
    expect(sessionOpenRowContent(databaseWith(), runOf('manual.refresh', '2026-12-15T00:05:00.000Z'))).toBeUndefined()
  })

  it('只存时区无关的事实：queuedAt 原样（UTC），不存跟随读者时区变化的派生布尔', () => {
    const queuedAt = '2026-12-15T00:00:30.000Z'
    const content = sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', queuedAt))
    expect(content?.payload).toMatchObject({ session: 'asia', queuedAt })
    // 「是不是迟到补跑」由读口按读者时区现算：库里存一个跟随读者时区变的布尔，换一次时区就会
    // 和时间轴打架（Chief 2026-12-15 拍口子，2026-12-15 产品经理定可见判据）。
    expect(content?.payload).not.toHaveProperty('lateCatchUp')
    expect(content?.payload).not.toHaveProperty('focusRef')
  })

  it('摘要照旧取前两段；读不到就只缺摘要、场次与排队时刻照样写，并留一条具名诊断', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const withSummary = sessionOpenRowContent(
      databaseWith({ payload: { sessionNarrative: { previous: '过去 8 小时横盘。', judgement: '费率翻负。' } } }),
      runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z')
    )
    expect(withSummary?.payload?.summary).toBe('过去 8 小时横盘。\n费率翻负。')
    expect(warn).not.toHaveBeenCalled()

    const withoutSummary = sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z'))
    expect(withoutSummary?.payload).not.toHaveProperty('summary')
    expect(withoutSummary?.payload?.session).toBe('asia')
    expect(withoutSummary?.payload?.queuedAt).toBe('2026-12-15T00:05:00.000Z')
    // 缺口要有一条内部记录才查得到（诊断码不上屏）。
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('MI_WORKLOG_SUMMARY_MISSING')
    warn.mockRestore()
  })
})
