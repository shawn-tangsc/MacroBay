import type { DshInvocationResult } from '@platform/ai/agent/frameworks/dsh/dshInvocationPort'
import type { AskBotInvocationResult } from './bypassEmbedAskBot'

/**
 * `DshInvocationPort.invoke` 的终态 → `ask_bot` 的四档结果（2026-12-10 第二笔接线）。
 *
 * 只做映射，不重试、不改超时：端口自己已经有「同会话串行 / 幂等 / watchdog」。
 * 映射表（只有一处，别在调用点再写一遍）：
 *
 * ```
 * completed + 非空正文        → { ok: true, text }
 * completed + 空正文          → empty-answer（终态但没内容，不是成功）
 * failed / dsh-empty-output   → empty-answer
 * failed / dsh-run-stopped    → aborted
 * failed / *timeout / not-ready → timeout
 * failed / 其它               → invoke-failed
 * ```
 */
export function mapDshInvocationToAskBot(result: DshInvocationResult): AskBotInvocationResult {
  const outcome = result.outcome
  if (outcome.state === 'completed') {
    const text = outcome.text.trim()
    if (text === '') return { ok: false, code: 'empty-answer' }
    return { ok: true, text }
  }
  // 下面每一档都把**DSH 自己的码与原文**带回去：只进日志（ask-bot-invoke-failed），不印给读者。
  if (outcome.state === 'timeout') return { ok: false, code: 'timeout', dshCode: outcome.code }
  if (outcome.state === 'failed') {
    const code = outcome.code
    const detail = outcome.detail === undefined ? {} : { detail: outcome.detail }
    if (code === 'dsh-empty-output') return { ok: false, code: 'empty-answer', dshCode: code, ...detail }
    if (code === 'dsh-run-stopped') return { ok: false, code: 'aborted', dshCode: code, ...detail }
    if (code === 'dsh-send-timeout' || code === 'dsh-read-timeout' || code === 'dsh-not-ready'
      || code === 'dsh-run-not-started') {
      return { ok: false, code: 'timeout', dshCode: code, ...detail }
    }
    return { ok: false, code: 'invoke-failed', dshCode: code, ...detail }
  }
  // running / waiting-human 不该出现在终态返回里；真出现了就是「还没完」，按超时那一档交回，
  // 绝不当成成功（那会让读者拿到一句空话）。
  return {
    ok: false,
    code: 'timeout',
    ...(outcome.state === 'unavailable' ? { dshCode: outcome.code, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }) } : {})
  }
}
