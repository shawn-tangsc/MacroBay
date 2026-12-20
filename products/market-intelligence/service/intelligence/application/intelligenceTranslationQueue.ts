/**
 * 产品侧薄装配（application 第八批）：翻译入队机制已迁入
 * `capabilities/data-sources/application/intelligenceTranslationQueue.ts`；这里只注入本产品 id。
 */
import type { JobRuntime } from '@platform/jobs'
import type { IntelligenceItem } from '@capabilities/intelligence'
import type { TranslateIntelligenceItemsJobInput } from '@capabilities/data-sources'
import { enqueueTranslationBatches as enqueueBase } from '@capabilities/data-sources'

const PRODUCT_ID = 'market-intelligence'

export async function enqueueTranslationBatches(
  jobRuntime: JobRuntime,
  input: TranslateIntelligenceItemsJobInput,
  items: readonly Pick<IntelligenceItem, 'itemId' | 'sourceId'>[]
): Promise<number> {
  return enqueueBase({ jobRuntime, productId: PRODUCT_ID }, input, items)
}
