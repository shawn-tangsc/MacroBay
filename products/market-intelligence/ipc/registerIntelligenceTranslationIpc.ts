/**
 * 产品侧薄装配（B1 data-sources 翻译底座）：翻译 IPC 注册机制已迁入
 * `capabilities/data-sources/ipc/registerIntelligenceTranslationIpc.ts`；这里只注入产品 id 与模块实例。
 */
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { JobRuntime } from '@platform/jobs'

import { registerIntelligenceTranslationIpc as registerBase } from '@capabilities/data-sources'
import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import { INTELLIGENCE_PRODUCT_ID } from '../service/intelligence/intelligenceModuleContracts'

export function registerIntelligenceTranslationIpc(
  register: ProductIpcRegistrar,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  void jobRuntime
  registerBase(INTELLIGENCE_PRODUCT_ID, register, intelligenceModule)
}
