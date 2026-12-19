/** 产品旧路径转发壳（§4.1.10）：结果条文案映射在 `capabilities/intelligence/i18n/newsInterpretationResultCopy.ts`，纯值经 `@capabilities/intelligence/browser` 转出；到期随旧路径清理批删除。 */
export {
  newsInterpretationResultCopy,
  newsInterpretationResultCopyKeys,
  type NewsInterpretationResultAction,
  type NewsInterpretationResultNotEligibleReason as NewsInterpretationNotEligibleReason,
  type NewsInterpretationResultState
} from '@capabilities/intelligence/browser'
