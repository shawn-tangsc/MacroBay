/** 分析输出方向的中文话术（产品 i18n 侧，不进 shared-contracts）。 */
export const marketAnalysisDirectionCopy = Object.freeze({
  directionWindows: Object.freeze({ short: '0-24 小时', medium: '1-7 天', long: '1-4 周' } as const),
  directionTerms: ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const
})
