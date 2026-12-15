import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { projectTriggerStatus, type TriggerStatusRow } from '../analysis/triggerStatusProjection'
import { sessionOpenRowContent } from './workLogLateRows'

/** 读者时区固定：开盘时刻按它换算，用例不跟着跑测试的机器漂。 */
const TIME_ZONE = 'Asia/Shanghai'

/**
 * 只回答「这一跑有没有摘要行」的库替身：场次与补跑判据都不查库，这一支只喂摘要。
 * 用真库会把这条用例变成迁移用例，而这里要钉的是 payload 的内容判据。
 */
function databaseWith(summary?: Readonly<Record<string, unknown>>): DatabaseSync {
  return {
    prepare: () => ({ get: () => (summary === undefined ? undefined : { payload_json: JSON.stringify(summary) }) })
  } as unknown as DatabaseSync
}

/** `timeZone: null` 表示「调用方没给时区」——不能传 `undefined`：那会命中默认参数，等于给了时区。 */
const runOf = (triggerKey: string, queuedAt: string, timeZone: string | null = TIME_ZONE) => ({
  runId: 'mi-ar-1', triggerKey, queuedAt, ...(timeZone === null ? {} : { timeZone })
})

/** 与时间轴那一行同源的账本行（`queued` 才会投影出 slotOpenAt / slotDelayed）；判定早于这一跑排队。 */
const queuedRow = (triggerKey: string, queuedAt: string): TriggerStatusRow => ({
  triggerKey,
  reasonCode: `session-slot-${triggerKey.split('.')[1]}`,
  decision: 'queued',
  createdAt: new Date(Date.parse(queuedAt) - 60_000).toISOString()
})

describe('盘口成功行的 payload（酉鸡自己的那三格）', () => {
  it('场次从触发键推：三场闭集各对一格；认不出的键不猜场次', () => {
    const asia = sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z'))
    expect(asia?.payload?.session).toBe('asia')
    expect(sessionOpenRowContent(databaseWith(), runOf('schedule.europe.open', '2026-12-15T08:05:00.000Z'))?.payload?.session).toBe('europe')
    expect(sessionOpenRowContent(databaseWith(), runOf('schedule.us.open', '2026-12-14T16:05:00.000Z'))?.payload?.session).toBe('us')
    // 闭集外的键（手动重跑等）不归这三场：不写场次，也不编一个「未知」——这一行因此没有内容。
    expect(sessionOpenRowContent(databaseWith(), runOf('manual.refresh', '2026-12-15T00:05:00.000Z'))).toBeUndefined()
  })

  it('迟到补跑与时间轴那一行同一判据：拿同一份 run 去投影，两边必须一致', () => {
    // 亚洲开盘 08:00（上海）：08:05 准时；10:05 已超过 2 小时覆盖窗；欧洲开盘 16:00，次日 07:00 才跑。
    const cases: ReadonlyArray<readonly [string, string, boolean]> = [
      ['schedule.asia.open', '2026-12-15T00:05:00.000Z', false],
      ['schedule.asia.open', '2026-12-15T02:05:00.000Z', true],
      ['schedule.europe.open', '2026-12-14T23:00:00.000Z', true],
      ['schedule.us.open', '2026-12-14T16:05:00.000Z', false]
    ]
    for (const [triggerKey, queuedAt, expected] of cases) {
      const projected = projectTriggerStatus([queuedRow(triggerKey, queuedAt)], { id: 'mi-ar-1', triggerKey, queuedAt }, TIME_ZONE)
      const content = sessionOpenRowContent(databaseWith(), runOf(triggerKey, queuedAt))
      expect(content?.payload?.lateCatchUp, `${triggerKey} ${queuedAt} 与时间轴不一致`).toBe(projected?.slotDelayed)
      expect(content?.payload?.lateCatchUp, `${triggerKey} ${queuedAt}`).toBe(expected)
    }
  })

  it('算不出开盘时刻（没给时区）就不写补跑这一格，不拿 false 冒充准时', () => {
    const content = sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z', null))
    expect(content?.payload?.session).toBe('asia')
    expect(content?.payload).not.toHaveProperty('lateCatchUp')
  })

  it('摘要照旧取前两段；读不到就只缺摘要、场次与补跑照样写，并留一条具名诊断', () => {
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
    expect(withoutSummary?.payload?.lateCatchUp).toBe(false)
    // 缺口要有一条内部记录才查得到（诊断码不上屏）。
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('MI_WORKLOG_SUMMARY_MISSING')
    warn.mockRestore()
  })

  it('focusRef 没有生产者也没有读口：这一行不写它', () => {
    const content = sessionOpenRowContent(databaseWith(), runOf('schedule.asia.open', '2026-12-15T00:05:00.000Z'))
    expect(content?.payload).not.toHaveProperty('focusRef')
  })
})
