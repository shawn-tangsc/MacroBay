import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'
import type { WriteAuditDeps } from '@platform/ai/product-tools/writeAudit'

import {
  handleConfigureIntelligenceSource,
  handleOperateIntelligenceSource,
  handleRequestSourceCredential,
  type SourceWriteServicePort
} from '../application/sourceWriteHandlers'
import {
  handleConfigureTranslation,
  type TranslationWriteHandlerDeps
} from '../application/translationWriteHandlers'
import { createDataSourcesWriteAudit } from '../application/sourceWriteAudit'
import {
  configureIntelligenceSourceInputSchema,
  configureTranslationInputSchema,
  dataSourcesWriteActionRules,
  operateIntelligenceSourceInputSchema,
  requestSourceCredentialInputSchema
} from './sourceToolSchemas'

/**
 * data-sources 四个 agent 工具的平台签名入口（manifest `entrypoints[].handler` 指向这里）。
 *
 * 产品旧的 `wrapProductToolHandler`（输入校验 → handler → 输出脱敏）与依赖注入一起迁到这里：
 * 装配处经 `configureDataSourcesServicePorts` 绑一次端口；未绑定时 fail-closed 回具名错误，不静默空答。
 */
export type DataSourcesToolPorts = Readonly<{
  sourcesService?: SourceWriteServicePort
  translationService?: TranslationWriteHandlerDeps['translationService']
  retryItemAssessment?: (input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>>
  audit?: WriteAuditDeps
  /** 统一端口里的产品数据目录；给了就由能力自己建变更日志（不再要装配注入 audit）。 */
  dataDir?: string
}>

let boundPorts: DataSourcesToolPorts | undefined
let boundAuditFromDataDir: WriteAuditDeps | undefined

export function setDataSourcesToolPorts(ports: DataSourcesToolPorts | undefined): void {
  boundPorts = ports
  boundAuditFromDataDir = ports?.audit === undefined && ports?.dataDir !== undefined
    ? createDataSourcesWriteAudit(ports.dataDir)
    : undefined
}

async function guarded(
  input: unknown,
  schema: Record<string, unknown>,
  actionRules: Parameters<typeof validateCapabilityInput>[2],
  run: () => Promise<unknown>
): Promise<unknown> {
  const validation = validateCapabilityInput(input, schema, actionRules)
  if (!validation.ok) throw new ProductToolGuardError(validation.code, validation.message)
  let output: unknown
  try {
    output = await run()
  } catch (error) {
    if (error instanceof ProductToolGuardError) throw error
    throw new ProductToolGuardError('handler-error', 'Tool execution failed.')
  }
  return guardProductToolOutput(output)
}

function sourceWritePorts(ports: DataSourcesToolPorts | undefined) {
  const service = ports?.sourcesService
  const retryItemAssessment = ports?.retryItemAssessment
  const audit = ports?.audit ?? boundAuditFromDataDir
  if (service === undefined || retryItemAssessment === undefined || audit === undefined) {
    throw new ProductToolGuardError('handler-error', 'data-sources-tool-unconfigured')
  }
  return { sourcesService: service, retryItemAssessment, audit }
}

function requestCredentialPorts(ports: DataSourcesToolPorts | undefined) {
  const service = ports?.sourcesService
  if (service === undefined) {
    throw new ProductToolGuardError('handler-error', 'data-sources-credential-tool-unconfigured')
  }
  return { sourcesService: service }
}

export async function handleConfigureIntelligenceSourceTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const ports = sourceWritePorts(boundPorts)
  return guarded(
    input,
    configureIntelligenceSourceInputSchema,
    dataSourcesWriteActionRules['configure_intelligence_source'],
    () => handleConfigureIntelligenceSource(input, {
      productId: context.productId,
      ...ports
    }, context)
  )
}

export async function handleOperateIntelligenceSourceTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const ports = sourceWritePorts(boundPorts)
  return guarded(
    input,
    operateIntelligenceSourceInputSchema,
    dataSourcesWriteActionRules['operate_intelligence_source'],
    () => handleOperateIntelligenceSource(input, {
      productId: context.productId,
      ...ports
    }, context)
  )
}

export async function handleRequestSourceCredentialTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const ports = requestCredentialPorts(boundPorts)
  return guarded(
    input,
    requestSourceCredentialInputSchema,
    undefined,
    () => handleRequestSourceCredential(input, {
      productId: context.productId,
      ...ports
    })
  )
}

export async function handleConfigureTranslationTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const translationService = boundPorts?.translationService
  const audit = boundPorts?.audit ?? boundAuditFromDataDir
  if (translationService === undefined || audit === undefined) {
    throw new ProductToolGuardError('handler-error', 'data-sources-translation-tool-unconfigured')
  }
  return guarded(
    input,
    configureTranslationInputSchema,
    dataSourcesWriteActionRules['configure_translation'],
    () => handleConfigureTranslation(input, { translationService, audit }, context)
  )
}
