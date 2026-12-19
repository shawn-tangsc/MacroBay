/**
 * 恐惧贪婪五档档位词的唯一实现（从产品 `analysisModelVocabulary` 的 `fearGreedBand` 迁入）。
 *
 * 分析提示词、工作记录内容与界面读同一份词；产品 `analysisModelVocabulary` 从这里取值，不另抄。
 */
export const fearGreedBandLabels = Object.freeze({
  'extreme-fear': '极端恐惧',
  fear: '恐惧',
  neutral: '中性',
  greed: '贪婪',
  'extreme-greed': '极端贪婪'
})
