import { describe, expect, it } from 'vitest'

import { writeTriggerOf } from './writeTrigger'

const base = {
  status: 'pooled',
  canWrite: 'writable',
  writable: true,
  validityState: 'ok',
  text: '一条已入库可写的素材',
  sourceRef: 'news:n1'
} as const

describe('§9.36.3 writeTriggerOf：只看已存字段，起单前求值一次', () => {
  it('不写边界：未过初评/未入池/过期/已用/在编/不可写/无内容/掉榜都不 start', () => {
    expect(writeTriggerOf({ ...base, status: 'pending_gate' })).toEqual({ action: 'skip', reason: 'not-gated' })
    expect(writeTriggerOf({ ...base, status: 'gate_failed' })).toEqual({ action: 'skip', reason: 'gate-failed' })
    expect(writeTriggerOf({ ...base, status: 'rejected' })).toEqual({ action: 'skip', reason: 'rejected' })
    expect(writeTriggerOf({ ...base, status: 'discarded' })).toEqual({ action: 'skip', reason: 'discarded' })
    expect(writeTriggerOf({ ...base, status: 'expired' })).toEqual({ action: 'skip', reason: 'expired' })
    expect(writeTriggerOf({ ...base, status: 'used' })).toEqual({ action: 'skip', reason: 'used' })
    expect(writeTriggerOf({ ...base, status: 'picked' })).toEqual({ action: 'skip', reason: 'order-exists' })
    expect(writeTriggerOf({ ...base, status: 'mystery' })).toEqual({ action: 'skip', reason: 'not-pooled' })
    expect(writeTriggerOf({ ...base, canWrite: 'unwritable' })).toEqual({ action: 'skip', reason: 'unwritable' })
    expect(writeTriggerOf({ ...base, writable: false })).toEqual({ action: 'skip', reason: 'unwritable' })
    expect(writeTriggerOf({ ...base, validityState: 'gone' })).toEqual({ action: 'skip', reason: 'expired' })
    expect(writeTriggerOf({ ...base, validUntil: 100 }, { nowMs: 100 })).toEqual({ action: 'skip', reason: 'expired' })
    expect(writeTriggerOf({ ...base, pickedPostId: 'postgen:x' })).toEqual({ action: 'skip', reason: 'order-exists' })
    expect(writeTriggerOf(base, { hasOrder: true })).toEqual({ action: 'skip', reason: 'order-exists' })
    expect(writeTriggerOf(base, { onBoard: false })).toEqual({ action: 'skip', reason: 'off-board' })
    expect(writeTriggerOf({ ...base, text: '  ', url: '' })).toEqual({ action: 'skip', reason: 'no-content' })
  })

  it('延迟写：热点只有事实行+证明行、解读未到 → defer；解读已补写（≥3 段）→ start', () => {
    const factOnly = '#热点（币安广场热榜第 1 名）\n\n#热点 · https://www.binance.com/zh-CN/square/hashtag/x'
    expect(writeTriggerOf({ ...base, sourceRef: 'square-hot-topic:x', text: factOnly }))
      .toEqual({ action: 'defer', reason: 'interpretation-pending' })
    const enriched = `${factOnly}\n\n解读原话：接下来会怎样、盯什么。\n\n发帖理由：值得写。`
    expect(writeTriggerOf({ ...base, sourceRef: 'square-hot-topic:x', text: enriched })).toEqual({ action: 'start' })
  })

  it('普通素材只看结构：只要已入库、可写、未过期、有内容就 start（不做内容/措辞/字数判断）', () => {
    expect(writeTriggerOf({ ...base, text: '短' })).toEqual({ action: 'start' })
    expect(writeTriggerOf({ ...base, text: '任何写法都不会被这里判掉', sourceRef: 'news:x' })).toEqual({ action: 'start' })
    expect(writeTriggerOf({ ...base, text: '', url: 'https://example.com/a' })).toEqual({ action: 'start' })
  })

  it('§2.39.2/PRD v62 off-board 只在调用方明确给 onBoard:false 时生效；未提供（右键/频道 A 不传）不判', () => {
    expect(writeTriggerOf({ ...base, sourceRef: 'square-hot-topic:slug-off' })).toEqual({ action: 'start' })
    expect(writeTriggerOf({ ...base, sourceRef: 'square-hot-topic:slug-off' }, { onBoard: true })).toEqual({ action: 'start' })
    expect(writeTriggerOf({ ...base, sourceRef: 'square-hot-topic:slug-off' }, { onBoard: false }))
      .toEqual({ action: 'skip', reason: 'off-board' })
  })
})
