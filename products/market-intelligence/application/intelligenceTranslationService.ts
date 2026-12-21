/**
 * 产品侧薄装配（B1 data-sources 翻译底座）：翻译服务机制已迁入
 * `capabilities/data-sources/application/intelligenceTranslationService.ts`；这里只注入本产品
 * 绑定（产品 id、源目录语言读口、文本净化实现），调用方签名不变。
 */
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { JobRuntime } from '@platform/jobs'
import type { IntelligenceTranslationPipeline, IntelligenceTranslationStorage } from '@capabilities/data-sources'
import { createIntelligenceTranslationService as createBase } from '@capabilities/data-sources'
import { sanitizeIntelligenceText } from '@capabilities/intelligence'

import { INTELLIGENCE_PRODUCT_ID } from '../service/intelligence/intelligenceModuleContracts'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'

export type { IntelligenceTranslationService } from '@capabilities/data-sources'
export { createDefaultTranslationSettings } from '@capabilities/data-sources'

export function createIntelligenceTranslationService(deps: {
  storage: IntelligenceTranslationStorage
  pipeline: IntelligenceTranslationPipeline
  jobRuntime: JobRuntime
  structuredModelInvocation: StructuredModelInvocationService
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
}) {
  return createBase({
    ...deps,
    productId: INTELLIGENCE_PRODUCT_ID,
    getSourceDefinition: getIntelligenceSourceDefinition,
    sanitizeText: sanitizeIntelligenceText
  })
}
