/**
 * 资金面（未羊）的触发键前缀，唯一一处：
 * - 稳定币（模块 `capital`）：`signal.capital.<ruleId>`，规则与日频到货都走它；
 * - ETF 净流（模块 `etf-flows`）：`signal.etf-flows.<ruleId>`，当前只有 `etf-flow-anomaly`。
 *
 * 两个模块 id 各自独立（briefing `moduleSignal` 的闭集），同属未羊这一条线。
 */
export const CAPITAL_SIGNAL_TRIGGER_PREFIX = 'signal.capital.'
export const ETF_FLOWS_SIGNAL_TRIGGER_PREFIX = 'signal.etf-flows.'
