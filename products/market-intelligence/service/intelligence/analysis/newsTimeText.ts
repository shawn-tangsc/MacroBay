import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import type { AgentFact } from '../../../contracts/marketAnalysisContracts'

/**
 * 观测时刻的**读者格式**串：`observedAtText` 的唯一实现（2026-12-07）。
 *
 * 为什么必须一处：校验要求「每条读数句里逐字包含该事实的观测时刻」，模型只能照抄我们给它的那份；
 * 提示词/任务消息用一套格式、校验用另一套，模型永远对不上（或干脆不写时刻）。所以：
 * 新闻线提示词、申猴任务消息、`newsValidation` 都调这一个函数——时刻格式化只有一处。
 *
 * 参数语义：`timeZone` 是读者设置时区（与界面 `useShellTimeFormat` 同一份），`language` 决定
 * 月份/时区的写法；精度固定到分钟（更细的秒对读者没有意义，也会让模型抄错）。
 */
export function newsObservedAtText(
  fact: Pick<AgentFact, 'observedAt'>,
  context: Readonly<{ timeZone: string; language: 'zh-CN' | 'en-US' }>
): string {
  if (!fact.observedAt) return ''
  return formatShellInstant(fact.observedAt, {
    timeZone: context.timeZone,
    locale: context.language,
    precision: 'minute'
  })
}
