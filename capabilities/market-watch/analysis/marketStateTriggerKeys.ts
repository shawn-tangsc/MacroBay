/**
 * 市场状态（子鼠）的触发键前缀。
 *
 * 两个前缀对应两条入口：
 * - 模块信号：`signal.market-state.<ruleId>`（急动 / 区间破位 / 读数翻面）；
 * - 周档：`market-state.weekly.<ISO 周>`（cron 每周一叫一次，不是信号键）。
 *
 * 前缀只在这里写一次：信号 producer、周档作业、校验与预测台账都读这一份。
 */
export const MARKET_STATE_SIGNAL_TRIGGER_PREFIX = 'signal.market-state.'
export const MARKET_STATE_WEEKLY_TRIGGER_PREFIX = 'market-state.weekly.'
/** 周档触发原因码（与产品 `analysisSignificancePolicy.reasonCodes.weeklyRegime` 同值）。 */
export const MARKET_STATE_WEEKLY_REASON_CODE = 'market-state-weekly'
