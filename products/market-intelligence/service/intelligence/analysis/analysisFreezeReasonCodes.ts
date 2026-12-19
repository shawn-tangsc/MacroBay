import { freezeFailureReasonCodeOf as freezeFailureReasonCodeOfOnPlatform } from '@platform/ai/analysis-run/freeze/reasonCodes'

/** 兼容转出：冻结原因码已下沉 `platform/ai/analysis-run/freeze/reasonCodes`，产品 marker 留在这里传。 */
export {
  classifyFreezeFailure,
  classifyFreezeFailureDetailed,
  signalFreezeFailureCodes,
  signalFreezeJobFailedReasonCode,
  signalTriggerRetryPolicy,
  type FreezeFailureClassification,
  type FreezeFailureKind
} from '@platform/ai/analysis-run/freeze/reasonCodes'

export function freezeFailureReasonCodeOf(error: unknown): string {
  return freezeFailureReasonCodeOfOnPlatform(error, 'MI_ANALYSIS_FREEZE_FAILURE_PERMANENT')
}
