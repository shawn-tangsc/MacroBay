import { registerMetricSourceParser } from '@capabilities/data-sources'
import { registerSentimentBucketPolicy } from '@capabilities/derivatives'

import { fearGreedSnapshotPolicy } from './contracts/fearGreedQueryContracts'
import { parseAlternativeFearGreedPayload } from './sources/alternativeFearGreedParser'

/**
 * 采集侧端口绑定（原产品 `application/dataSourcePortBindings.ts`）：
 * 恐惧贪婪解析器 + 驾驶舱用的情绪五档策略（边界只在 `fearGreedSnapshotPolicy` 一处定义）。
 */
export function installSentimentDataSourcePorts(): void {
  registerMetricSourceParser('alternative-fear-greed', (payload, config) =>
    parseAlternativeFearGreedPayload(payload, config))
  registerSentimentBucketPolicy({
    minimum: fearGreedSnapshotPolicy.score.minimum,
    maximum: fearGreedSnapshotPolicy.score.maximum,
    buckets: fearGreedSnapshotPolicy.buckets
  })
}
