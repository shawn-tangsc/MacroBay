/** 产品旧路径转发壳（§4.1.10）：采集写库订阅在 `capabilities/data-sources/ui/read/intelligenceDataChangedClient.ts`，纯值经 `@capabilities/data-sources/browser` 转出；产品事件通道的产品 id 由产品侧调用方绑定。到期随旧路径清理批删除。 */
export type { ProductEventSubscribe } from './productsInvoke'
export {
  subscribeIntelligenceDataChanged,
  type IntelligenceDataChangedSubscribe
} from '@capabilities/data-sources/browser'
