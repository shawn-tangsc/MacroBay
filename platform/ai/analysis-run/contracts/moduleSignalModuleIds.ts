/** 模块 id 闭集：信号读侧、徽记与能力校验共用一份声明。 */
export const MODULE_SIGNAL_MODULE_IDS = Object.freeze([
  'open-interest', 'etf-flows', 'macro-calendar', 'news-sentiment', 'ust-rates',
  'market-state', 'funding-rate', 'capital', 'fear-greed'
] as const)

export type ModuleSignalModuleId = (typeof MODULE_SIGNAL_MODULE_IDS)[number]
