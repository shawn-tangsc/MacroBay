/** 搬迁转发壳（A8 intelligence）：正文在 `capabilities/intelligence/analysis/newsEventStaleness.ts`，经 `@capabilities/intelligence` 转出；C8 删旧时删本文件。 */
export {
  decideNewsEventStaleness,
  newsEventDateInTextOf,
  newsEventStaleSentenceOf,
  newsEventStalenessMaxAgeMs,
  newsEventStalenessPolicy,
  type NewsEventStalenessDecision
} from '@capabilities/intelligence'
