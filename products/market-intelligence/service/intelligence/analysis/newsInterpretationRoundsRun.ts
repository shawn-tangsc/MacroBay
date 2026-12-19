import {
  newsAudienceForRecord,
  newsBrevityRules,
  runNewsInterpretationRounds as capabilityRunNewsInterpretationRounds,
  type NewsRoundInvokeText,
  type NewsRoundOutcome
} from '@capabilities/intelligence'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export { newsAudienceForRecord, newsBrevityRules, type NewsRoundInvokeText, type NewsRoundOutcome }

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function runNewsInterpretationRounds(
  input: Parameters<typeof capabilityRunNewsInterpretationRounds>[0]
): ReturnType<typeof capabilityRunNewsInterpretationRounds> {
  return capabilityRunNewsInterpretationRounds({
    ...input,
    vocabulary: input.vocabulary ?? analysisModelVocabulary
  })
}
