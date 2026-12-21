import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import { releaseLookupCapabilities } from '@capabilities/event-watch'
import {
  configureIntelligenceSourceInputSchema,
  configureIntelligenceSourceOutputSchema,
  operateIntelligenceSourceInputSchema,
  operateIntelligenceSourceOutputSchema
} from '@capabilities/intelligence'
import { rosterCapabilities } from '@platform/ai/product-tools/rosterCapability'
import {
  configureTranslationInputSchema,
  configureTranslationOutputSchema,
  requestSourceCredentialInputSchema,
  requestSourceCredentialOutputSchema
} from './writeCapabilitySchemas'

const READ_OUTPUT_BYTES = 64 * 1024
/**
 * The single source of truth for the read surface (design 152 §3).
 *
 * `handlerId` is stable and declared here; `handlerRegistry.ts` maps every one of them to product
 * code and fails at registration if a mapping is missing. Timeouts stay in the 5–10 s range: these
 * are reads over local stores or a bounded month query, never an analysis run.
 */
export const intelligenceAgentCapabilities = [
  {
    id: 'configure_intelligence_source',
    domain: 'source-config',
    kind: 'write',
    title: { 'zh-CN': '修改情报源配置', 'en-US': 'Configure intelligence source' },
    description:
      '修改一个情报源的配置，每次调用都会先请用户确认。action=save-profile 只改采集预设、是否计入情绪与监控标的——不能改启用状态、凭据或自由配置；action=set-enabled 启用或停用一个源。返回 changed（逐字段 before/after）与改动前后的配置修订号。限制：凭据只通过 request_source_credential 交接，绝不经过本工具；未知 sourceId 会失败且不做任何修改；sourceSpecificConfigJson 与 credentialRef 一律不被接受。说明：有几个界面没有读取者的 profile 字段已从写入口冻结——字段与既有值保留，重新接线时把写入口加回来。',
    inputSchema: configureIntelligenceSourceInputSchema,
    outputSchema: configureIntelligenceSourceOutputSchema,
    handlerId: 'market-intelligence.configure-intelligence-source',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'operate_intelligence_source',
    domain: 'operations',
    kind: 'write',
    title: { 'zh-CN': '情报源运行操作', 'en-US': 'Operate intelligence source' },
    description:
      '对情报源执行一次性运行操作，每次调用都会先请用户确认。action=run-now 立即采集一次并返回 worker 动作与排队时间；action=test-connection 测试连接并返回 ok、message 与 testedAt；action=retry-assessment 重试单条情报的评估并返回评估/失败条数。限制：这些动作不修改配置，所以 changed 为空；源未启用或未就绪时由产品服务拒绝，本工具不会顺手替你启用；不读取、不返回任何凭据或原始响应。',
    inputSchema: operateIntelligenceSourceInputSchema,
    outputSchema: operateIntelligenceSourceOutputSchema,
    handlerId: 'market-intelligence.operate-intelligence-source',
    timeoutMs: 15_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'configure_translation',
    domain: 'translation',
    kind: 'write',
    title: { 'zh-CN': '配置与补翻翻译', 'en-US': 'Configure translation' },
    description:
      '修改翻译设置或排队翻译任务，每次调用都会先请用户确认。action=save-settings 只改自动翻译开关、目标语言、供应商/模型与标题/摘要/证据摘录三个开关；action=queue-missing 以 manual-selection 原因补翻缺失项，可用 itemIds、clusterIds、filters、targetLocale 限定范围；action=retry-failed 以 retry-failed 原因重试失败项。限制：未提供的设置字段保持原值；不返回翻译正文以外的内部记录，也不读取或返回模型凭据；队列为空表示当前没有待处理项，不代表翻译已完成。',
    inputSchema: configureTranslationInputSchema,
    outputSchema: configureTranslationOutputSchema,
    handlerId: 'market-intelligence.configure-translation',
    timeoutMs: 15_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'request_source_credential',
    domain: 'source-config',
    kind: 'handoff',
    title: { 'zh-CN': '发起凭据填写', 'en-US': 'Request source credential' },
    description:
      '当某个情报源需要凭据而用户尚未填写时，返回产品配置抽屉「数据源」屏里那个源的填写入口，而不是索要或接收密钥。输出只有 handoff、sourceId、settingsDrawer 与需要填写的字段名（如 apiKey；无需凭据的源为空数组）。限制：不返回、不回显、不校验任何密钥、掩码或历史；用户填完后应改用 test-connection 验证，绝不要让用户在对话里粘贴 key。',
    inputSchema: requestSourceCredentialInputSchema,
    outputSchema: requestSourceCredentialOutputSchema,
    handlerId: 'market-intelligence.request-source-credential',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  ...releaseLookupCapabilities, ...rosterCapabilities
] as const satisfies readonly IntelligenceAgentCapability[]
export type CapabilityId = (typeof intelligenceAgentCapabilities)[number]['id']
