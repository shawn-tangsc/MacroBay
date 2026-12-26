/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 「这一轮在动」的进度读数：`events`/`usage` 仍是 chat 里已落库 bot 正文的条数与字符数
 * （`usage` 的字符数语义被 `turnPort.outputChars` 依赖，不能混入 token）；`steps`/`tokens`
 * 是 DSH `run-stats`（`sessionStats` / `tokenUsage`）给出的额外进展信号。
 *
 * 为什么不能只看 bot 正文（2026-12-26 真机）：白尾/朱尾重启后的两单都是两段长推理+工具调用
 * （约 50s/90s），期间没有任何 bot 正文；只看正文会让 120s 看门狗把已经跑起来的轮次误判成
 * `dsh-run-not-started`（两单实际只比看门狗晚 8–10 秒完成）。DSH 在每次 step 结束/assistant
 * message 时推进 `steps`/`turns` 与 token 用量，即使还没产出正文，也能证明这一轮在动。
 */
export type DshRunProgress = Readonly<{ events: number; usage: number; steps: number; tokens: number }>

const numberField = (source: unknown, key: string): number => {
  if (source === null || typeof source !== 'object') return 0
  const value = (source as Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function runProgressOf(input: Readonly<{
  texts: readonly Readonly<{ text: string }>[]
  /** `run-stats` 的 `value`；拿不到/格式不对时按 0 处理（不改变只看正文的原判据）。 */
  stats: unknown
}>): DshRunProgress {
  const values = input.stats !== null && typeof input.stats === 'object'
    ? input.stats as Record<string, unknown>
    : undefined
  const steps = numberField(values?.sessionStats, 'steps') + numberField(values?.sessionStats, 'turns')
  const tokenUsage = values?.tokenUsage
  const tokens = tokenUsage !== null && typeof tokenUsage === 'object'
    ? Object.values(tokenUsage as Record<string, unknown>).reduce<number>((sum, value) => (
        sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0)
      ), 0)
    : 0
  return {
    events: input.texts.length,
    usage: input.texts.reduce((total, item) => total + item.text.length, 0),
    steps,
    tokens
  }
}
