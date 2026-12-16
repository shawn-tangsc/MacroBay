import { beforeEach, describe, expect, it } from 'vitest'

import {
  claimDshHost, getDshHostOwner, releaseDshHost,
  resetDshHostOwner, subscribeDshHostOwner
} from './bypassEmbedOwnership'

/**
 * 「同一份视图同一时刻只挂一处」的裁决（2026-12-05）。
 *
 * 这条一旦松动，表现是**某一边忽然空了**——两个宿主各自 attach/setBounds，后报的挤走前一个，
 * 而且不报错。所以四条判据都写死：抽屉能抢、页签不能抢、只释放自己的、没人时谁先来谁拿。
 */

beforeEach(() => {
  resetDshHostOwner()
})

describe('视图持有权', () => {
  it('没人持有时，页签能拿到', () => {
    expect(claimDshHost('tab')).toBe(true)
    expect(getDshHostOwner()).toBe('tab')
  })

  it('页签拿着时，抽屉能抢占（抽屉是盖住整窗的浮层）', () => {
    claimDshHost('tab')
    expect(claimDshHost('drawer', { preempt: true })).toBe(true)
    expect(getDshHostOwner()).toBe('drawer')
  })

  it('抽屉拿着时，页签不许抢（抢了会把抽屉的视图挤走，而挤走不报错）', () => {
    claimDshHost('drawer', { preempt: true })
    expect(claimDshHost('tab')).toBe(false)
    expect(getDshHostOwner()).toBe('drawer')
  })

  it('只释放自己那一份：页签释放不了抽屉的持有', () => {
    claimDshHost('drawer', { preempt: true })
    releaseDshHost('tab')
    expect(getDshHostOwner()).toBe('drawer')
    releaseDshHost('drawer')
    expect(getDshHostOwner()).toBe(null)
  })

  it('认领与释放都会通知订阅者（两边要同步占位与接回）', () => {
    const seen: Array<string | null> = []
    const off = subscribeDshHostOwner(() => seen.push(getDshHostOwner()))
    claimDshHost('tab')
    releaseDshHost('tab')
    off()
    claimDshHost('drawer', { preempt: true })
    expect(seen).toEqual(['tab', null])
  })
})
