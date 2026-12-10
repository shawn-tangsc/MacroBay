/**
 * `ask_bot` 的**跨 bot 问话**（2026-12-11）：工作流把某几段派给写手时用它。
 *
 * 为什么单独成模块：`bypassEmbedAskBot.ts` 正卡在 500 行上限，而这两件都是**纯函数装配**
 * （拿「怎么问」和「怎么递归」两个回调，不碰注册表、不碰配额），抽出来最好读也最好测。
 *
 * 两条硬约束：
 * 1. **超时/失败与空回答分开**——旧 `ask` 把失败吞成空串，日志里分不清「写手没回」和「交了空」；
 * 2. **只许一层**——被叫起来的那个 bot 再想叫别人，直接回 `nested-ask-bot`，防 ask_bot 套 ask_bot 递归。
 */
import type { AskBotInvocationResult, AskBotOutcome } from './bypassEmbedAskBot'

/** 一次问话的终态：超时/失败与空回答分开（旧 ask 把失败吞成空串）。 */
export type AskBotAskStatus = 'ok' | 'empty' | 'timeout' | 'failed'

export type AskOnceWithStatus = (text: string) => Promise<Readonly<{ text: string; status: AskBotAskStatus }>>

export type AskOtherGoal = Readonly<{ botName: string; goal: string }>

export type AskOtherResult =
  | Readonly<{ ok: true; text: string; status: AskBotAskStatus }>
  | Readonly<{ ok: false; code: string }>

/** 旧 `ask` 的兼容外形：只回文本；失败只留一行原因日志（与原先行为一致）。 */
export function makeAsk(
  invoke: (text: string) => Promise<AskBotInvocationResult>,
  onFail?: (code: string) => void
): (text: string) => Promise<string> {
  return async (text) => {
    const result = await invoke(text)
    if (!result.ok) onFail?.(result.code)
    return result.ok ? result.text : ''
  }
}

/** 带终态的「问目标一句」：`invoke` 由调用方绑好目标与幂等键。 */
export function makeAskWithStatus(invoke: (text: string) => Promise<AskBotInvocationResult>): AskOnceWithStatus {
  return async (text) => {
    const result = await invoke(text)
    if (result.ok) return { text: result.text, status: result.text.trim() === '' ? 'empty' : 'ok' }
    return { text: '', status: result.code === 'timeout' ? 'timeout' : 'failed' }
  }
}

/** 跨 bot 问话：`run` 是调用方传进来的「以更深一层再跑一单」，配额与超时仍由那一层管。 */
export function makeAskOther(input: Readonly<{
  depth: number
  run: (goal: AskOtherGoal) => Promise<AskBotOutcome>
}>): (goal: AskOtherGoal) => Promise<AskOtherResult> {
  return async (goal) => {
    if (input.depth >= 1) return { ok: false, code: 'nested-ask-bot' }
    const nested = await input.run(goal)
    if (!nested.ok) return { ok: false, code: nested.failure.code }
    return { ok: true, text: nested.text, status: nested.text.trim() === '' ? 'empty' : 'ok' }
  }
}
