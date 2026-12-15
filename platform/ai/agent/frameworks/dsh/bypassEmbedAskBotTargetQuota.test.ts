import { describe, expect, it } from 'vitest'

import { ASK_BOT_TARGET_LIMIT, ASK_BOT_TARGET_WINDOW_MS, createAskBot } from './bypassEmbedAskBot.ts'

/**
 * 同一目标 60 秒的派活上限（用户 2026-12-12 定「一任务一群」后从 3 放宽到 12）。
 *
 * 这条闸同时被 `ask_bot` 工具、工作流里的 `askOther` 与产品侧的 `askOtherBot` 共用——它们是
 * **同一个 `createAskBot` 实例**，`targetHits` 只有一份，产品入口没有另开桶。
 *
 * 证到：常量是 12；窗口内第 12 次放行、第 13 次 `quota-exceeded`；窗口滑过 60 秒后重新放行；
 *       不同目标各自计数（一只用满不影响另一只）。
 * 没证到：真机上一次手动派单真的建出 12 个群——那要 DSH 与真实通道都在，只能真机验。
 */
const roles = [
  { roleId: 'zodiac-dog', name: '小道童一卦' },
  { roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }
]
const rosterMap = { 'zodiac-dog': 'session-dog-current', 'zodiac-snake': 'session-snake-current' }

function harness() {
  let clock = 1_000_000
  const askBot = createAskBot({
    roles: () => roles,
    rosterMap: () => rosterMap,
    botExists: (botId) => botId === 'session-dog-current' || botId === 'session-snake-current',
    invoke: async () => ({ ok: true as const, text: 'GROUP:取证·CPI 年率' }),
    callerContext: () => null,
    readChannelMaterial: () => null,
    now: () => clock
  })
  return { askBot, advance: (ms: number) => { clock += ms } }
}

describe('同目标 60 秒上限（一任务一群：3 → 12）', () => {
  it('上限常量是 12，不是 3', () => {
    expect(ASK_BOT_TARGET_LIMIT).toBe(12)
  })

  it('窗口内第 12 次放行、第 13 次 quota-exceeded', async () => {
    const h = harness()
    const outcomes = []
    for (let index = 0; index < 13; index += 1) {
      outcomes.push(await h.askBot.ask({ botName: '小道童一卦', goal: `请建群 ${index + 1}` }))
    }
    expect(outcomes.slice(0, 12).every((outcome) => outcome.ok)).toBe(true)
    expect(outcomes[12]).toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
  })

  it('窗口滑过 60 秒后重新放行（滑动窗口，不是一次性用掉）', async () => {
    const h = harness()
    for (let index = 0; index < 12; index += 1) {
      await h.askBot.ask({ botName: '小道童一卦', goal: `g${index}` })
    }
    h.advance(ASK_BOT_TARGET_WINDOW_MS + 1)
    await expect(h.askBot.ask({ botName: '小道童一卦', goal: 'g-after' })).resolves.toMatchObject({ ok: true })
  })

  it('不同目标各自计数：一只用满不影响另一只', async () => {
    const h = harness()
    for (let index = 0; index < 12; index += 1) {
      await h.askBot.ask({ botName: '小道童一卦', goal: `g${index}` })
    }
    await expect(h.askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '另一只' })).resolves.toMatchObject({ ok: true })
  })
})
