import {
  failMonkeyWork,
  newsRoundsWiringOf as capabilityNewsRoundsWiringOf,
  publishMonkeyWork,
  type MonkeyWorkSink,
  type NewsRoundsWiring
} from '@capabilities/intelligence'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export { failMonkeyWork, publishMonkeyWork, type MonkeyWorkSink, type NewsRoundsWiring }

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function newsRoundsWiringOf(
  input: Parameters<typeof capabilityNewsRoundsWiringOf>[0]
): ReturnType<typeof capabilityNewsRoundsWiringOf> {
  return capabilityNewsRoundsWiringOf({
    ...input,
    vocabulary: input.vocabulary ?? analysisModelVocabulary
  })
}
