import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'

import { analysisOutputValidationPolicy } from './analysisConstants'

/** 市场分析校验策略：语言无关上限来自 shared-contracts，方向话术来自平台 prompt。 */
export const marketAnalysisValidationPolicy = Object.freeze({
  ...analysisOutputValidationPolicy,
  ...marketAnalysisDirectionCopy
})
