/**
 * 产品装配：情报流水线入队机制已迁入 `@capabilities/data-sources`
 * （`enqueueIntelligencePipelineJobs`）。这里只注入产品 id 与作业标题。
 */
import type { JobRuntime } from '@platform/jobs'
import { enqueueIntelligencePipelineJobs as enqueueIn } from '@capabilities/data-sources'

const PRODUCT_ID = 'market-intelligence'

export async function enqueueIntelligencePipelineJobs(
  // 只用到 `enqueueDefinition`：收窄到这一项，定时回捞这类只拿得到注册能力的调用方也能用，
  // 不必为了一个入队点伪造一整个运行时。
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition'>,
  jobIds: readonly string[],
  payload: Record<string, unknown>
): Promise<void> {
  return enqueueIn(jobRuntime, jobIds, payload, {
    productId: PRODUCT_ID,
    titleOf: (handlerId) => `Intelligence ${handlerId.split('.').pop() ?? handlerId}`
  })
}
