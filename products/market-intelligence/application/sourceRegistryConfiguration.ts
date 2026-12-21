/**
 * 源注册表生成物的唯一注入点（设计 §4.1.10 ②）：产品启动/模块加载把生成物投影注入 data-sources；
 * 具体源项数据在 `capabilities/generated/sourceRegistry`，产品不再持有条目表。
 */
import { configureSourceRegistry } from '@capabilities/data-sources/browser'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

configureSourceRegistry({ sourceCatalogEntries, providerSourceItems })
