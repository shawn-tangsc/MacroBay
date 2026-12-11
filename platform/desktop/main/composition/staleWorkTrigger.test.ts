import { beforeEach, describe, expect, it } from 'vitest'

import { resetStaleWorkTriggerForTest, runStaleWorkCheck, setStaleWorkReader } from './staleWorkTrigger'

const NOW = Date.parse('2026-12-12T06:00:00Z')

beforeEach(() => resetStaleWorkTriggerForTest())

describe('死账触发点（2026-12-12：产品读账 → 递清单给祖师爷）', () => {
  it('有死账 → 触发一次，goal 原样交给祖师爷', async () => {
    const goals: string[] = []
    setStaleWorkReader(() => ({ count: 2, goal: '请补终态：askbot:a｜sent' }))
    const outcome = await runStaleWorkCheck({ ask: async (goal) => { goals.push(goal); return null }, now: NOW })
    expect(outcome).toBe('triggered')
    expect(goals).toEqual(['请补终态：askbot:a｜sent'])
  })

  it('没有死账 → 不触发（省一次模型调用）', async () => {
    let called = false
    setStaleWorkReader(() => ({ count: 0, goal: '' }))
    const outcome = await runStaleWorkCheck({ ask: async () => { called = true }, now: NOW })
    expect(outcome).toBe('no-rows')
    expect(called).toBe(false)
  })

  it('1 小时内不重复触发；force 可以强制再看一次', async () => {
    setStaleWorkReader(() => ({ count: 1, goal: 'g' }))
    expect(await runStaleWorkCheck({ ask: async () => null, now: NOW })).toBe('triggered')
    expect(await runStaleWorkCheck({ ask: async () => null, now: NOW + 5 * 60 * 1000 })).toBe('skipped-recent')
    expect(await runStaleWorkCheck({ ask: async () => null, now: NOW + 5 * 60 * 1000, force: true })).toBe('triggered')
  })

  it('没有 ask 入口（平台还没建）→ ask-unavailable，不抛', async () => {
    setStaleWorkReader(() => ({ count: 1, goal: 'g' }))
    expect(await runStaleWorkCheck({ ask: null, now: NOW })).toBe('ask-unavailable')
  })

  it('没有 reader（产品还没装配）→ no-reader', async () => {
    expect(await runStaleWorkCheck({ ask: async () => null, now: NOW })).toBe('no-reader')
  })
})
