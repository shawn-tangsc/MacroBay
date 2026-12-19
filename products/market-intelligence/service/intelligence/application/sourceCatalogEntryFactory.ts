/**
 * 搬迁转发壳（B1）：条目构造器机制已迁 `@capabilities/data-sources`，
 * 产品这里只绑定自己的适用性种子表（53 条数据待按架构师裁定拆回 owner）。
 */
import { createSourceCatalogEntryFactory } from '@capabilities/data-sources/browser'
import { APPLICABILITY_BY_SOURCE_ID } from './sourceCatalogApplicability'

export const source = createSourceCatalogEntryFactory(APPLICABILITY_BY_SOURCE_ID)
