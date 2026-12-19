import type { SignalSeverity } from './moduleSignal'

/**
 * 信号严重度的**人话名**（用户 2026-12-13：详情页不上屏内部码）。
 *
 * 与事件类那份（`newsEventKindLabels`）同一个理由、同一个形状：几处都要显示严重度，
 * 各写一套迟早漂；这里一处定义，谁要显示就来取。
 *
 * 闭集只有三档（`SignalSeverity`）：表用类型绑死，加一档而不补名字就是编译错；
 * 认不出的值返回 `undefined`，**不回落原码上屏**。
 */
export const SIGNAL_SEVERITY_LABELS: Readonly<Record<SignalSeverity, Readonly<{ zh: string; en: string }>>> = Object.freeze({
  high: Object.freeze({ zh: '高', en: 'High' }),
  medium: Object.freeze({ zh: '中', en: 'Medium' }),
  low: Object.freeze({ zh: '低', en: 'Low' })
})

/** 严重度 → 人话；不认识的值返回 `undefined`（不回落原码上屏）。 */
export function signalSeverityLabelOf(
  severity: string | undefined,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): string | undefined {
  if (severity === undefined || severity.trim() === '') return undefined
  const label = SIGNAL_SEVERITY_LABELS[severity as SignalSeverity]
  if (label === undefined) return undefined
  return language === 'en-US' ? label.en : label.zh
}
