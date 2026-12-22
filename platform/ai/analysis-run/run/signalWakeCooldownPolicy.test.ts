import { describe, expect, it } from 'vitest'

import { decideSignalWake, signalWakeCooldownPolicy } from './signalWakeCooldownPolicy'

/**
 * 唤起去重窗（用户 2026-12-10 方案 3 的第二层）：主判据是市场状态的状态机，
 * 这一层只防「反复进出但幅度很小」的抖动——同一规则同一资产 60 分钟内只唤起一次。
 */
const key = 'signal.market-state.range-break-btc'
const row = (createdAt: string, decision = 'queued', triggerKey = key) => ({ triggerKey, decision, createdAt })

describe('唤起去重窗', () => {
  it('blocks a second wake inside the window and names the reason', () => {
    const decided = decideSignalWake({ triggerKey: key, now: '2026-12-10T03:30:00.000Z', rows: [row('2026-12-10T03:00:00.000Z')] })
    expect(decided).toMatchObject({ wake: false, reasonCode: 'market-state-cooldown', lastWakeAt: '2026-12-10T03:00:00.000Z' })
  })

  it('wakes again once the window has passed', () => {
    expect(decideSignalWake({ triggerKey: key, now: '2026-12-10T04:00:01.000Z', rows: [row('2026-12-10T03:00:00.000Z')] })).toEqual({ wake: true })
  })

  it('does not let blocked attempts push the window forward', () => {
    // 被挡的那次没有花出分析，不能刷新窗口——否则一直抖动就永远不唤起。
    const decided = decideSignalWake({
      triggerKey: key, now: '2026-12-10T03:30:00.000Z',
      rows: [row('2026-12-10T03:00:00.000Z'), row('2026-12-10T03:15:00.000Z', 'skipped'), row('2026-12-10T03:28:00.000Z', 'skipped')]
    })
    expect(decided).toMatchObject({ wake: false, lastWakeAt: '2026-12-10T03:00:00.000Z' })
  })

  it('keeps rules and assets independent', () => {
    // 同一规则换资产（ETH）、同一资产换规则都各算各的——窗口按 triggerKey 计。
    expect(decideSignalWake({ triggerKey: 'signal.market-state.range-break-eth', now: '2026-12-10T03:30:00.000Z', rows: [row('2026-12-10T03:00:00.000Z')] }))
      .toEqual({ wake: true })
    expect(decideSignalWake({ triggerKey: 'signal.market-state.sharp-move-btc', now: '2026-12-10T03:30:00.000Z', rows: [row('2026-12-10T03:00:00.000Z')] }))
      .toEqual({ wake: true })
  })

  it('fails open on a broken clock instead of going silent forever', () => {
    expect(decideSignalWake({ triggerKey: key, now: 'not-a-time', rows: [row('2026-12-10T03:00:00.000Z')] })).toEqual({ wake: true })
  })

  it('declares the window it uses, in one place', () => {
    expect(signalWakeCooldownPolicy.windowMs).toBe(60 * 60 * 1000)
    expect(signalWakeCooldownPolicy.reasonCode).toBe('market-state-cooldown')
  })
})
