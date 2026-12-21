import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import {
  handleGetOperationsHealth,
  handleGetSourceDetail,
  handleListIntelligenceSources,
  type ReadSourceHandlerDeps,
  type SafeIntelligenceTranslationSettings,
  type SafeTranslationModuleStatus,
  type SafeTranslationStatus
} from '@capabilities/data-sources'
import { guardedIntelligenceTool } from './intelligenceToolGuard'
import {
  listSourcesInputSchema,
  listSourcesOutputSchema,
  operationsHealthInputSchema,
  operationsHealthOutputSchema,
  sourceDetailInputSchema,
  sourceDetailOutputSchema,
  translationStatusInputSchema,
  translationStatusOutputSchema
} from '@platform/ai/product-tools/readCapabilitySchemas'

/**
 * 源运维与翻译状态 4 条读工具（`get_operations_health` / `list_intelligence_sources` /
 * `get_source_detail` / `get_translation_status`）：从产品 `agent-capabilities/capabilityCatalog.ts`
 * 归位到 intelligence 公开入口（§4.1.20.4）。源读实现本体在 `@capabilities/data-sources`，这里只持有
 * 工具元数据与晚绑定端口；未接线时抛具名错误，不造空结果。
 */
const READ_OUTPUT_BYTES = 64 * 1024

export const operationsHealthTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取本产品后台运行面的整体状态：已注册的调度数、正在运行的任务数、最近一次任务时间，以及是否存在需要关注的卡住状态，并附固定文案的 caveats。限制：它不回答单个源的健康与新鲜度——那由 get_source_health 按时间边界回答；也不返回日志正文或任何凭据。',
  title: { 'zh-CN': '运行健康', 'en-US': 'Operations health' },
  inputSchema: operationsHealthInputSchema,
  outputSchema: operationsHealthOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-operations-health',
  discoveryDomain: 'operations'
})

export const listSourcesTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '列出一个安装里存在的情报源及其配置与凭据状态：是否启用、采集节奏、保留策略，以及 revision（配置修订号）。限制：返回的是投影，不含 profileId、credentialRef、sourceSpecificConfigJson 或任何密钥/掩码；credentialStatus 只有布尔值与最近校验时间。默认只列已启用的源，includeDisabled=true 才包含停用项；domain 按面板归属过滤为 dashboard 或 calendar。',
  title: { 'zh-CN': '情报源清单', 'en-US': 'Intelligence sources' },
  inputSchema: listSourcesInputSchema,
  outputSchema: listSourcesOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'list-intelligence-sources',
  discoveryDomain: 'source-config'
})

export const sourceDetailTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取单个情报源的完整只读投影：配置、健康状态与凭据是否已保存（只有布尔值与最近校验时间），并带上源定义的说明、认证方式与需要用户填写的字段名。限制：未知 sourceId 返回 state=unavailable；不返回 profileId、credentialRef、sourceSpecificConfigJson、maskedPreview 或任何密钥，也不返回原始采集载荷。',
  title: { 'zh-CN': '情报源详情', 'en-US': 'Source detail' },
  inputSchema: sourceDetailInputSchema,
  outputSchema: sourceDetailOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-source-detail',
  discoveryDomain: 'source-config'
})

export const translationStatusTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取翻译模块的只读状态：模块计数（待翻译/失败/已翻译、最近任务）、当前设置与目标语言，以及逐条翻译状态。限制：不返回翻译正文以外的内部记录，也不触发任何翻译；queued 为空的含义是当前没有待处理项，不是翻译已完成。',
  title: { 'zh-CN': '翻译状态', 'en-US': 'Translation status' },
  inputSchema: translationStatusInputSchema,
  outputSchema: translationStatusOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-translation-status',
  discoveryDomain: 'translation'
})

export type IntelligenceTranslationStatusPort = Readonly<{
  getModuleStatus: () => Promise<SafeTranslationModuleStatus>
  getSettings: () => Promise<SafeIntelligenceTranslationSettings>
  getStatus: () => Promise<Record<string, SafeTranslationStatus>>
}>

export type IntelligenceSourceOpsToolsPort = Readonly<{
  sourceRead: ReadSourceHandlerDeps
  translationStatus: IntelligenceTranslationStatusPort
}>

let boundPort: IntelligenceSourceOpsToolsPort | undefined

/** 产品装配在启动时接上源运维与翻译状态读口；传 `undefined` 只供用例清理。 */
export function setIntelligenceSourceOpsToolsPort(port: IntelligenceSourceOpsToolsPort | undefined): void {
  boundPort = port
}

function requirePort(): IntelligenceSourceOpsToolsPort {
  if (boundPort === undefined) throw new ProductToolGuardError('handler-error', 'intelligence-source-ops-tools-not-wired')
  return boundPort
}

export async function handleGetOperationsHealthTool(input: unknown): Promise<unknown> {
  const port = requirePort()
  return guardedIntelligenceTool(input, operationsHealthTool.inputSchema, undefined,
    () => handleGetOperationsHealth(input, port.sourceRead))
}

export async function handleListIntelligenceSourcesTool(input: unknown): Promise<unknown> {
  const port = requirePort()
  return guardedIntelligenceTool(input, listSourcesTool.inputSchema, undefined,
    () => handleListIntelligenceSources(input, port.sourceRead))
}

export async function handleGetSourceDetailTool(input: unknown): Promise<unknown> {
  const port = requirePort()
  return guardedIntelligenceTool(input, sourceDetailTool.inputSchema, undefined,
    () => handleGetSourceDetail(input, port.sourceRead))
}

export async function handleGetTranslationStatusTool(input: unknown): Promise<unknown> {
  const service = requirePort().translationStatus
  return guardedIntelligenceTool(input, translationStatusTool.inputSchema, undefined, async () => {
    const [module, settings, queue] = await Promise.all([
      service.getModuleStatus(),
      service.getSettings(),
      service.getStatus()
    ])
    return {
      state: 'available',
      module,
      settings: {
        autoTranslateEnabled: settings.autoTranslateEnabled,
        targetLocale: settings.targetLocale,
        resolvedTargetLocale: settings.resolvedTargetLocale,
        providerId: settings.providerId,
        modelId: settings.modelId,
        translateTitle: settings.translateTitle,
        translateSummary: settings.translateSummary,
        translateEvidenceExcerpt: settings.translateEvidenceExcerpt
      },
      queue,
      caveats: []
    }
  })
}
