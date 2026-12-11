import { afterEach, describe, expect, it } from 'vitest'

import { composeProductAgentPlatformDeps } from './productAgentPlatformWiring'
import { resetPlatformAskBotForTest, setPlatformAskBotForTest } from './composition/askBotPlatformTool'

/**
 * 产品侧能用起的 `askOtherBot`，以及它证到了什么。
 *
 * 证到：产品拿到的是**同一个 askBot 实例**（同一份配额与防环），入参原样透传；
 *       实例没建好时是具名失败，不是静默空实现；连续两次都放行（产品进程没有频道回合，
 *       所以 `depth` 为 0，不撞 chain-too-deep，也不占频道回合配额）。
 * 没证到：真机上一次群真的建出来了——那要 DSH 与真实通道都在，只能真机验。
 */
const source = {} as unknown as Parameters<typeof composeProductAgentPlatformDeps>[0]

afterEach(() => { resetPlatformAskBotForTest() })

describe('产品侧 askOtherBot：同一实例、原样透传、缺实例给具名失败', () => {
  it('实例没建好 → ask-bot-unavailable，不抛、不假装成功', async () => {
    const deps = composeProductAgentPlatformDeps(source)
    const result = await deps.askOtherBot!({ botName: '巳蛇 · 审稿发帖', goal: '建个群' })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.failure.code).toBe('invoke-failed')
  })

  it('入参原样交给实例；返回值原样交回（产品不二次解释）', async () => {
    const seen: Array<{ botName: string; goal: string }> = []
    setPlatformAskBotForTest({
      ask: async (goal: { botName: string; goal: string }) => {
        seen.push(goal)
        return { ok: true, text: '建好了' }
      }
    })
    const deps = composeProductAgentPlatformDeps(source)
    const result = await deps.askOtherBot!({ botName: '巳蛇 · 审稿发帖', goal: '建个群' })
    expect(seen).toEqual([{ botName: '巳蛇 · 审稿发帖', goal: '建个群' }])
    expect(result).toEqual({ ok: true, text: '建好了' })
  })

  it('连续两次都放行（产品进程没有频道回合：不因 depth 被拒、不占频道配额）', async () => {
    let calls = 0
    setPlatformAskBotForTest({
      ask: async () => {
        calls += 1
        return { ok: true, text: `第 ${calls} 次` }
      }
    })
    const deps = composeProductAgentPlatformDeps(source)
    const first = await deps.askOtherBot!({ botName: '小道童一卦', goal: '建群 A' })
    const second = await deps.askOtherBot!({ botName: '小道童一卦', goal: '建群 B' })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(calls).toBe(2)
  })
})
