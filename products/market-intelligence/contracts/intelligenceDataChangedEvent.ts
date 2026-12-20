/** 兼容转出（§4.1.10）：采集写库事件契约已迁入 `capabilities/data-sources/contracts/intelligenceDataChangedEvent.ts`，纯值经 `@capabilities/data-sources/browser` 转出。 */
export {
  INTELLIGENCE_DATA_CHANGED_EVENT,
  parseIntelligenceDataChanged,
  type IntelligenceDataChangedPayload
} from '@capabilities/data-sources/browser'
