import { INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB } from '@capabilities/data-sources'

/**
 * 新条目入队归一用的 handler id：作业定义 id 是迁移期旧命名空间常量
 * （`INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB`），**不能**用 `ports.productId` 拼——
 * 产品改名 crypto 后拼出的 `crypto.normalizeRawRecords` 没有注册的 handler。
 */
export function intelligenceNewItemQueuedJobIds(): readonly string[] {
  return Object.freeze([INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB])
}
