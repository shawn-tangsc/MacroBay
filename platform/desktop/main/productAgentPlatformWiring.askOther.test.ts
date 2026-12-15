import { afterEach, describe, expect, it } from 'vitest'

import { ASK_BOT_TARGET_LIMIT, createAskBot } from '@platform/ai/agent/frameworks/dsh/bypassEmbedAskBot'
import type { AskBotInvocationResult } from '@platform/ai/agent/frameworks/dsh/bypassEmbedAskBot'
import {
  PRODUCT_ASK_SYNC_WINDOW_MS, platformAskBotOf, resetPlatformAskBotForTest, setPlatformAskBotForTest
} from './composition/askBotPlatformTool'
import { composeProductAgentPlatformDeps } from './productAgentPlatformWiring'

/**
 * 产品侧能用的 `askOtherBot`，以及这条用例**证到了什么、没证到什么**。
 *
 * 证到（都是**真实例** `createAskBot`，不是 mock 出来的 ask）：
 *  - 产品进程没有频道回合（`callerContext` 恒为 null）时发起调用，不会被防环判成嵌套；
 *  - 连续两次、以及同一目标 60 秒第 3 次都放行；第 4 次是 `quota-exceeded`——配额是实例那一份，
 *    产品入口没有另开桶、也没有绕过；
 *  - **此刻有别的 bot 一单在飞**（链非空）时，产品发起的根调用仍放行，而同形状的裸 `ask` 仍被判
 *    `chain-too-deep`——根标记没有放宽防环；
 *  - 实例还没建好时是具名失败，不是静默空实现。
 *
 * 没证到：
 *  - 真机上一次群真的建出来了（要 DSH 与真实通道都在，只能真机验）；
 *  - 频道那一层的「逐回合配额」——产品调用压根不进频道回合，这层配额没有被消耗，也就无法在这条
 *    用例里被观察到（`invoke` 收到的只有 botId、goal、requestKey 与超时）。
 */
const roles = [
  { roleId: 'zodiac-dog', name: '小道童一卦' },
  { roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }
]
const rosterMap = { 'zodiac-dog': 'session-dog-current', 'zodiac-snake': 'session-snake-current' }
const botExists = (botId: string) => botId === 'session-dog-current' || botId === 'session-snake-current'

/** 真实例；`callerContext` 恒空 = 产品进程（没有频道回合）。 */
function realAskBot(options: {
  invoke: (input: { botId: string; goal: string; requestKey: string; timeoutMs: number }) => Promise<AskBotInvocationResult>
  syncWindowMs?: number
}) {
  return createAskBot({
    roles: () => roles,
    rosterMap: () => rosterMap,
    botExists,
    invoke: options.invoke,
    callerContext: () => null,
    readChannelMaterial: () => null,
    // 产品进程里没有频道回合可登记；等价于「不在任何回合里」。
    ...(options.syncWindowMs === undefined ? {} : { syncWindowMs: options.syncWindowMs })
  })
}

/** 生产接线同一个构造函数：标成根调用（同步窗默认 120 秒，用例可指定短窗）。 */
function install(askBot: ReturnType<typeof createAskBot>, syncWindowMs?: number) {
  setPlatformAskBotForTest(syncWindowMs === undefined ? platformAskBotOf(askBot) : platformAskBotOf(askBot, syncWindowMs))
  return composeProductAgentPlatformDeps({} as unknown as Parameters<typeof composeProductAgentPlatformDeps>[0])
}

afterEach(() => { resetPlatformAskBotForTest() })

describe('产品侧 askOtherBot：同一实例、根调用、配额照旧', () => {
  it('实例没建好 → ask-bot-unavailable，不抛、不假装成功', async () => {
    const deps = composeProductAgentPlatformDeps({} as unknown as Parameters<typeof composeProductAgentPlatformDeps>[0])
    const result = await deps.askOtherBot!({ botName: '小道童一卦', goal: '建个群' })
    expect(result).toEqual({ ok: false, code: 'ask-bot-unavailable' })
  })

  it('入参原样交给实例；返回值翻成产品那一面的形状（成功带 status）', async () => {
    const seen: Array<{ botId: string; goal: string }> = []
    const askBot = realAskBot({
      invoke: async (input) => {
        seen.push({ botId: input.botId, goal: input.goal })
        return { ok: true, text: 'GROUP:取证·CPI 年率' }
      }
    })
    const deps = install(askBot)
    const result = await deps.askOtherBot!({ botName: '小道童一卦', goal: '请建群：取证·CPI 年率' })
    expect(seen).toEqual([{ botId: 'session-dog-current', goal: '请建群：取证·CPI 年率' }])
    expect(result).toEqual({ ok: true, text: 'GROUP:取证·CPI 年率', status: 'ok' })
  })

  it('连续两次都不因 depth 被拒；同一目标 60 秒第 3 次仍放行，第 4 次是实例的 quota-exceeded', async () => {
    const calls: string[] = []
    const askBot = realAskBot({
      invoke: async (input) => {
        calls.push(input.goal)
        return { ok: true, text: `第 ${calls.length} 次` }
      }
    })
    const deps = install(askBot)
    const outcomes = []
    const total = ASK_BOT_TARGET_LIMIT + 1
    for (let index = 0; index < total; index += 1) {
      outcomes.push(await deps.askOtherBot!({ botName: '小道童一卦', goal: `建群 ${index + 1}` }))
    }
    // 上限内全部放行：产品进程没有频道回合，不撞 chain-too-deep、也不被当成嵌套；
    // 第 total 次撞的是**目标配额**（同一只 60 秒 ASK_BOT_TARGET_LIMIT 次）——用的是实例那一份闸，没有另开桶。
    expect(outcomes.slice(0, ASK_BOT_TARGET_LIMIT).every((outcome) => outcome.ok)).toBe(true)
    expect(outcomes[ASK_BOT_TARGET_LIMIT]).toEqual({ ok: false, code: 'quota-exceeded' })
    expect(calls).toHaveLength(ASK_BOT_TARGET_LIMIT)
  })

  it('入口窗口内没答完（pending）：不把「已派出」那句当答案，回 status=timeout', async () => {
    const askBot = realAskBot({
      invoke: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { ok: true, text: 'GROUP:取证·CPI 年率' }
      },
      syncWindowMs: 1
    })
    const deps = install(askBot, 1)
    const result = await deps.askOtherBot!({ botName: '小道童一卦', goal: '请建群：取证·CPI 年率' })
    expect(result).toEqual({ ok: true, text: '', status: 'timeout' })
  })

  it('产品入口默认同步窗 120 秒，长于建群 90 秒闸（40 秒会把迟到回执丢掉）', async () => {
    // 90 秒是 groupCreate 的单问闸（POST_GROUP_CREATE_TIMEOUT_MS）；平台这一侧必须比它长。
    expect(PRODUCT_ASK_SYNC_WINDOW_MS).toBeGreaterThan(90_000)
    const seen: Array<number | undefined> = []
    // 生产里存进槽位的就是 platformAskBotOf 包过的那个入口；这里用假实例只为看见它传了什么。
    const fake = {
      ask: async (input: { syncWindowMs?: number }) => {
        seen.push(input.syncWindowMs)
        return { ok: true as const, text: 'GROUP:取证·CPI 年率' }
      },
      inFlightTargets: () => []
    } as unknown as ReturnType<typeof createAskBot>
    setPlatformAskBotForTest(platformAskBotOf(fake))
    const deps = composeProductAgentPlatformDeps({} as unknown as Parameters<typeof composeProductAgentPlatformDeps>[0])
    await deps.askOtherBot!({ botName: '小道童一卦', goal: '请建群：取证·CPI 年率' })
    expect(seen).toEqual([PRODUCT_ASK_SYNC_WINDOW_MS])
  })

  it('调用方指定短窗时，窗口真的按它走（不是被实例默认值截断）', async () => {
    // 实例自己的默认窗压到 1ms；入口给 80ms、目标 20ms 答完 → 必须拿到正文，而不是 pending。
    const askBot = realAskBot({
      invoke: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { ok: true, text: 'GROUP:取证·CPI 年率' }
      },
      syncWindowMs: 1
    })
    const deps = install(askBot, 80)
    await expect(deps.askOtherBot!({ botName: '小道童一卦', goal: '请建群：取证·CPI 年率' }))
      .resolves.toEqual({ ok: true, text: 'GROUP:取证·CPI 年率', status: 'ok' })
  })

  it('此刻有别的 bot 一单在飞：产品发起的根调用放行，同形状的裸 ask 仍是 chain-too-deep', async () => {
    // 一只目标挂在在飞调用上不返回：链里从此留着它（模拟「另一条 bot 的活正在等」）。
    const hanging = new Promise<AskBotInvocationResult>(() => {})
    const askBot = realAskBot({
      invoke: async (input) => (input.botId === 'session-dog-current'
        ? hanging
        : { ok: true, text: 'GROUP:取证·CPI 年率' }),
      syncWindowMs: 1
    })
    const deps = install(askBot)
    // 不 await：它的 invoke 永不返回，链一直非空。
    void askBot.ask({ botName: '小道童一卦', goal: '一条正在等的活' })
    await new Promise((resolve) => setTimeout(resolve, 5))

    // 产品进程点的那一下：没有频道回合，但它是**根**，不是套娃 → 放行。
    const root = await deps.askOtherBot!({ botName: '巳蛇 · 新闻编辑部', goal: '请建群：取证·CPI 年率' })
    expect(root.ok).toBe(true)

    // 同一时刻、同一形状，但没标根的裸 ask（旧路径）：仍按嵌套拒——根标记没有放宽防环。
    const bare = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '我也要建群' })
    expect(bare).toMatchObject({ ok: false, failure: { code: 'chain-too-deep' } })
  })
})
