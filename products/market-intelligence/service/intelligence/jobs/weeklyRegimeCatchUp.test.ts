import { describe, expect, it } from 'vitest'

import { decideWeeklyCatchUp } from './weeklyRegimeCatchUp'
import { marketStateWeeklyTriggerKey } from './marketStateWeeklyRegimeJob'

/**
 * 周档补跑（Chief 2026-12-14）：周一 08:00（读者时区）那一刻程序没在跑，这一周就会凭空少一份判断。
 *
 * 三条规则：本周的键已有运行 → 不排；还没到本周一 08:00 → 不排；已过点且键不存在 → 补跑一次。
 * 键与定时那一跳**逐字相同**，所以「同一周只跑一次」靠键去重，不靠内存标记。
 */
const SHANGHAI = 'Asia/Shanghai'

describe('周档补跑', () => {
  it('本周已跑过：启动不重复排', () => {
    const now = new Date('2026-12-14T02:00:00.000Z') // 北京周一 10:00，已过 08:00
    const decision = decideWeeklyCatchUp({ now, timeZone: SHANGHAI, hasRunThisWeek: () => true })
    expect(decision).toEqual({ action: 'skip', reason: 'already-ran', triggerKey: marketStateWeeklyTriggerKey(now) })
  })

  /**
   * 上海读者的周一 08:00 正好落在 UTC 周一 00:00，所以「还没到点」这一档在上海只出现在
   * **上一周**的尾巴上：12-13 23:00Z 还是 UTC 的 W50，W50 的周一 08:00（12-07）早就过了，
   * 补跑它是对的——真正的「未到点」用纽约读者验（下一条）。
   */
  it('上海：UTC 周尾那几小时，补跑的是本周（UTC）的那一次', () => {
    const now = new Date('2026-12-13T23:00:00.000Z')
    expect(decideWeeklyCatchUp({ now, timeZone: SHANGHAI, hasRunThisWeek: () => false }))
      .toMatchObject({ action: 'enqueue', triggerKey: 'market-state.weekly.2026-W50' })
  })

  it('上海：到了 UTC 新一周、但本周一发车点是 00:00Z——过了就补', () => {
    const now = new Date('2026-12-14T00:30:00.000Z')
    expect(decideWeeklyCatchUp({ now, timeZone: SHANGHAI, hasRunThisWeek: () => false }))
      .toMatchObject({ action: 'enqueue', triggerKey: 'market-state.weekly.2026-W51' })
  })

  it('已过点且本周没有运行：补跑一次，键与定时那一跳逐字相同', () => {
    const now = new Date('2026-12-14T05:16:00.000Z') // 北京周一 13:16（真机重启那一刻）
    const decision = decideWeeklyCatchUp({ now, timeZone: SHANGHAI, hasRunThisWeek: () => false })
    expect(decision).toEqual({
      action: 'enqueue',
      triggerKey: marketStateWeeklyTriggerKey(now),
      weekDueAt: '2026-12-14T00:00:00.000Z', // 北京周一 08:00
      reason: 'startup-catch-up'
    })
    if (decision.action !== 'enqueue') throw new Error('unreachable')
    expect(decision.triggerKey).toBe('market-state.weekly.2026-W51')
  })

  it('纽约读者：本周一 08:00 是 13:00Z，不讲上海的时间', () => {
    const beforeDue = new Date('2026-12-14T12:00:00.000Z')
    expect(decideWeeklyCatchUp({ now: beforeDue, timeZone: 'America/New_York', hasRunThisWeek: () => false }).action).toBe('skip')
    const afterDue = new Date('2026-12-14T14:00:00.000Z')
    const decision = decideWeeklyCatchUp({ now: afterDue, timeZone: 'America/New_York', hasRunThisWeek: () => false })
    expect(decision.action === 'enqueue' && decision.weekDueAt).toBe('2026-12-14T13:00:00.000Z')
  })

  it('时钟读不出来：不排，也不猜', () => {
    const now = new Date('not-a-time')
    expect(decideWeeklyCatchUp({ now, timeZone: SHANGHAI, hasRunThisWeek: () => false }))
      .toMatchObject({ action: 'skip', reason: 'invalid-clock' })
  })
})
