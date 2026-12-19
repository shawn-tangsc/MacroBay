/**
 * 搬迁转发壳（B1）：元数据默认值机制已迁 `@capabilities/data-sources/application/sourceCatalogMetadata`。
 * 产品旧路径保留同名导出，调用方与用例不变。
 */
export {
  defaultEventFamily,
  defaultImpactScopes,
  inferDataDomain,
  inferIntelligenceLayer,
  inferReliabilityTier
} from '@capabilities/data-sources/browser'
