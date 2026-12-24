import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { resolveBotLaneId, runAgentTaskInBotLane } from './hotTopicsBotLane'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('热点/博主帖模型调用进平台 bot 车道（2026-12-25）', () => {
  it('同 bot 并发两单排队：整段串行，不并发换段（最大同时执行 1）', async () => {
    let active = 0
    let maxActive = 0
    const order: string[] = []
    const resolve = async () => ({ botId: 'session-qingwei' })
    const task = (name: string, holdMs: number) => runAgentTaskInBotLane({
      agentId: 'zodiac-monkey-fetch',
      workKey: name,
      resolve
    }, async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      order.push(`start:${name}`)
      await sleep(holdMs)
      order.push(`end:${name}`)
      active -= 1
      return name
    })
    await Promise.all([task('first', 30), task('second', 5)])
    expect(maxActive).toBe(1)
    expect(order).toEqual(['start:first', 'end:first', 'start:second', 'end:second'])
  })

  it('botId 由 resolve(agentId) 解析：与 ask_bot / 频道应答共用同一把锁 key', async () => {
    const seen: string[] = []
    const resolve = async (roleKey: string) => {
      seen.push(roleKey)
      return { botId: 'session-qingwei' }
    }
    expect(await resolveBotLaneId('zodiac-monkey-fetch', resolve)).toBe('session-qingwei')
    expect(seen).toEqual(['zodiac-monkey-fetch'])
    // 取不到运行时：退 agentId，仍按 bot 串行（不造另一把锁）。
    expect(await resolveBotLaneId('zodiac-monkey-digest', async () => undefined)).toBe('zodiac-monkey-digest')
  })

  it('不同 bot 各自一把锁：青尾与墨尾并发时互不等待', async () => {
    let active = 0
    let maxActive = 0
    const run = (botId: string) => runAgentTaskInBotLane({
      agentId: botId === 'session-qingwei' ? 'zodiac-monkey-fetch' : 'zodiac-monkey-digest',
      workKey: botId,
      resolve: async () => ({ botId })
    }, async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await sleep(20)
      active -= 1
    })
    await Promise.all([run('session-qingwei'), run('session-mowei')])
    expect(maxActive).toBe(2)
  })

  it('两处调用都已接入 runAgentTaskInBotLane（青尾 askAgent / 墨尾 askDigest）', () => {
    const source = readFileSync(
      join(process.cwd(), 'capabilities/intelligence/application/squareHotTopicsRuntime.ts'),
      'utf8'
    )
    const wrapped = source.match(/runAgentTaskInBotLane\(\{/g) ?? []
    expect(wrapped).toHaveLength(2)
    expect(source).toContain('agentId: INTELLIGENCE_MONKEY_FETCH_AGENT_ID')
    expect(source).toContain('agentId: INTELLIGENCE_MONKEY_DIGEST_AGENT_ID')
  })
})
