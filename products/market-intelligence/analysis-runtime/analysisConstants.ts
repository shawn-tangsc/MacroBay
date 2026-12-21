/**
 * 产品侧分析输出规则视图：语言无关契约来自 shared-contracts，价格反应判据来自 market-watch，
 * 中文方向话术留在产品 i18n 侧。
 */
import {
  analysisOutputValidationPolicy,
  marketAnalysisUnsafeOutputPolicy
} from '@capabilities/shared-contracts'
import {
  isMarketReactionFact,
  marketReactionEvidencePolicy,
  marketReactionFactCoverageIncomplete
} from '@capabilities/market-watch'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'

export {
  isMarketReactionFact,
  marketAnalysisUnsafeOutputPolicy,
  marketReactionEvidencePolicy,
  marketReactionFactCoverageIncomplete
}

export const marketAnalysisValidationPolicy = Object.freeze({
  ...analysisOutputValidationPolicy,
  ...marketAnalysisDirectionCopy
})
