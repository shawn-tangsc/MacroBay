import { describe, expect, it } from 'vitest'

import { cardSourceReadiness, cardSourceTone, type CardSourceReadiness } from './cardSourceStatusTone'

/**
 * 卡头灯的四档判据表（用户 2026-12-09 定，ui-rules §5）。
 *
 * 这一层只管「几路源的就绪度 → 一档」；谁是哪几路源由各卡的纯函数投影。
 * 用例按**最容易写反的组合**排：三路坏一路好是黄不是红，四路全坏才是红。
 */
const R = (value: CardSourceReadiness): CardSourceReadiness => value

describe('四路就绪度 → 卡头灯一档', () => {
  it('四路都读到且新 → 绿', () => {
    expect(cardSourceTone([R('reading'), R('reading'), R('reading'), R('reading')])).toBe('ok')
  })

  it('三路不通、一路通 → 黄（有一路通就不算红）', () => {
    expect(cardSourceTone([R('failed'), R('failed'), R('failed'), R('reading')])).toBe('warn')
  })

  it('四路全都调不通 → 红', () => {
    expect(cardSourceTone([R('failed'), R('failed'), R('failed'), R('failed')])).toBe('bad')
  })

  it('四路都未接/没启用 → 灰', () => {
    expect(cardSourceTone([R('not-connected'), R('not-connected'), R('not-connected'), R('not-connected')])).toBe('muted')
  })

  it('一路未接、三路通 → 黄（部分未接是降级，不是灰）', () => {
    expect(cardSourceTone([R('not-connected'), R('reading'), R('reading'), R('reading')])).toBe('warn')
  })

  it('一路旧读数 → 黄（源通、数滞后）', () => {
    expect(cardSourceTone([R('stale'), R('reading'), R('reading'), R('reading')])).toBe('warn')
  })

  it('确实没有数据（empty）→ 黄：不是「拿不到」（不红），也不是「数据新」（不绿）', () => {
    expect(cardSourceTone([R('empty'), R('empty'), R('empty'), R('empty')])).toBe('warn')
  })

  it('只读到一部分（partial）→ 黄', () => {
    expect(cardSourceTone([R('partial'), R('reading'), R('reading'), R('reading')])).toBe('warn')
  })

  it('还没回来不与「通」混算：一路 loading 三路通 → 黄；全部 loading → 灰', () => {
    expect(cardSourceTone([R('loading'), R('reading'), R('reading'), R('reading')])).toBe('warn')
    expect(cardSourceTone([R('loading'), R('loading'), R('loading'), R('loading')])).toBe('muted')
  })

  it('两路不通两路未接 → 黄（不是全不通，也不是全未接）', () => {
    expect(cardSourceTone([R('failed'), R('failed'), R('not-connected'), R('not-connected')])).toBe('warn')
  })

  it('没有可判的源 → 灰（不冒充绿，也不冒充红）', () => {
    expect(cardSourceTone([])).toBe('muted')
  })
})

describe('单个读口状态 → 就绪度', () => {
  it('idle 是「没开」不是「读失败」', () => {
    expect(cardSourceReadiness('idle')).toBe('not-connected')
  })

  it('四态一一对应，stale 只在真的读到时成立', () => {
    expect(cardSourceReadiness('loading')).toBe('loading')
    expect(cardSourceReadiness('available')).toBe('reading')
    expect(cardSourceReadiness('available', true)).toBe('stale')
    expect(cardSourceReadiness('partial')).toBe('partial')
    expect(cardSourceReadiness('empty')).toBe('empty')
    expect(cardSourceReadiness('unavailable')).toBe('failed')
  })
})
