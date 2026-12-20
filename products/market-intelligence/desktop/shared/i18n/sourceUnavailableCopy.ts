/** 产品旧路径转发壳（§4.1.10）：来源不可用文案表在 `capabilities/data-sources/i18n/sourceUnavailableCopy.ts`，纯值经 `@capabilities/data-sources/browser` 转出；到期随旧路径清理批删除。 */
export {
  SOURCE_UNAVAILABLE_FALLBACK_KEY,
  looksLikeReasonCode,
  sourceUnavailableSentence
} from '@capabilities/data-sources/browser'
