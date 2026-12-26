import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'
import { fearGreedBandLabels } from '../contracts/fearGreedLabels'

/** 恐惧贪婪与分析情绪数据系列的中文词。 */
export const sentimentAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'fear-greed-index': '恐惧与贪婪指数',
    'fear-greed-band': '情绪档位',
    'fear-greed-previous-band': '上一次发布的情绪档位',
    'fear-greed-change-points': '与上一次发布相比的点数变化',
    'fear-greed-band-streak-days': '档内连续读数天数',
    'fear-greed-percentile': '一年分位',
    'fear-greed-percentile-basis-days': '一年分位基数天数'
  }),
  fearGreedBand: fearGreedBandLabels,
  caveat: Object.freeze({
    'sentiment-not-computed-as-of': '情绪指标尚未计算',
    'fear-greed-series-unavailable': '恐惧贪婪日序列读不到，档位与变化无从判断',
    'fear-greed-band-streak-window-capped': '档内天数已到窗口边界，只能确定至少这么多天',
    'vix-unavailable': 'VIX 读数读不到',
    'dvol-unavailable': 'DVOL 读数读不到',
    'dvol-not-connected': 'DVOL 还没接上'
  })
}) satisfies MarketAnalysisVocabularyFragment
