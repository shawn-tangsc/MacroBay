import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import { buildCapabilityAgentToolCapabilities } from '@platform/ai/product-tools/capabilityToolCapabilities'
import {
  marketIntelligenceEvidenceInputSchema,
  marketIntelligenceQueryOutputSchema,
  marketIntelligenceTimeBoundInputSchema
} from './capabilitySchemas'
import {
  eventWatchCalendarCapabilities,
  releaseLookupCapabilities
} from '@capabilities/event-watch'
import {
  configureIntelligenceSourceInputSchema,
  configureIntelligenceSourceOutputSchema,
  dailyPulseInputSchema,
  dailyPulseOutputSchema,
  explainFigureTool,
  latestConclusionInputSchema,
  latestConclusionOutputSchema,
  operateIntelligenceSourceInputSchema,
  operateIntelligenceSourceOutputSchema,
  timelineInputSchema,
  timelineOutputSchema
} from '@capabilities/intelligence'
import {
  crossAssetSnapshotTool,
  marketAnalysisContextTool
} from '@capabilities/market-watch'
import { rosterCapabilities } from './rosterCapability'
import {
  describeCapabilitiesInputSchema,
  describeCapabilitiesOutputSchema,
  listSourcesInputSchema,
  listSourcesOutputSchema,
  operationsHealthInputSchema,
  operationsHealthOutputSchema,
  sourceDetailInputSchema,
  sourceDetailOutputSchema,
  translationStatusInputSchema,
  translationStatusOutputSchema
} from './readCapabilitySchemas'
import {
  configureCrossAssetInterfaceInputSchema,
  configureCrossAssetInterfaceOutputSchema,
  configureTranslationInputSchema,
  configureTranslationOutputSchema,
  requestSourceCredentialInputSchema,
  requestSourceCredentialOutputSchema
} from './writeCapabilitySchemas'

const READ_OUTPUT_BYTES = 64 * 1024
const ANALYSIS_OUTPUT_BYTES = 256 * 1024

function requireDeclaredCapability(
  list: readonly IntelligenceAgentCapability[],
  id: string
): IntelligenceAgentCapability {
  const found = list.find((capability) => capability.id === id)
  if (found === undefined) throw new Error(`capability-declaration-missing:${id}`)
  return found
}

const marketWatchDeclared = buildCapabilityAgentToolCapabilities({
  productId: 'market-intelligence',
  tools: [
    { toolName: 'get_market_analysis_context', metadata: marketAnalysisContextTool },
    { toolName: 'get_cross_asset_snapshot', metadata: crossAssetSnapshotTool }
  ],
  domainOf: (toolName) => (toolName === 'get_cross_asset_snapshot' ? 'cross-asset' : undefined)
})
const marketAnalysisContextCapability: IntelligenceAgentCapability = {
  ...requireDeclaredCapability(marketWatchDeclared, 'get_market_analysis_context'),
  maxOutputBytes: ANALYSIS_OUTPUT_BYTES
}
const crossAssetSnapshotCapability = requireDeclaredCapability(marketWatchDeclared, 'get_cross_asset_snapshot')
const explainFigureCapability = requireDeclaredCapability(
  buildCapabilityAgentToolCapabilities({
    productId: 'market-intelligence',
    tools: [{ toolName: 'explain_figure', metadata: explainFigureTool }]
  }),
  'explain_figure'
)
const calendarQueryCapability = requireDeclaredCapability(eventWatchCalendarCapabilities, 'query_macro_calendar')
const calendarStateCapability = requireDeclaredCapability(eventWatchCalendarCapabilities, 'get_calendar_state')
const operateMacroCalendarCapability = requireDeclaredCapability(eventWatchCalendarCapabilities, 'operate_macro_calendar')

/**
 * The single source of truth for the read surface (design 152 §3).
 *
 * `handlerId` is stable and declared here; `handlerRegistry.ts` maps every one of them to product
 * code and fails at registration if a mapping is missing. Timeouts stay in the 5–10 s range: these
 * are reads over local stores or a bounded month query, never an analysis run.
 */
export const intelligenceAgentCapabilities = [
  marketAnalysisContextCapability,
  explainFigureCapability,
  {
    id: 'query_sentiment_snapshot',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情绪快照查询', 'en-US': 'Sentiment snapshot' },
    description:
      'Query sentiment snapshot visible at a historical asOf timestamp. The answer is bounded by asOf and never includes data detected later; missing source coverage is reported as a caveat, not filled in.',
    inputSchema: marketIntelligenceTimeBoundInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.query-sentiment-snapshot',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'query_sentiment_series',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情绪序列查询', 'en-US': 'Sentiment series' },
    description:
      'Query sentiment series visible at a historical asOf timestamp. Gaps mean the series could not answer that window; they are not zero values.',
    inputSchema: marketIntelligenceTimeBoundInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.query-sentiment-series',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'query_related_events',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '相关事件查询', 'en-US': 'Related events' },
    description:
      'Query related market intelligence events at asOf. Each event carries its source and evidence references; nothing outside the asOf cut-off is returned.',
    inputSchema: marketIntelligenceTimeBoundInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.query-related-events',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'query_impact_timeline',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '影响时间线查询', 'en-US': 'Impact timeline' },
    description:
      'Query impact timeline visible at asOf. Directions and confidence are the stored assessments, not a new inference by this tool.',
    inputSchema: marketIntelligenceTimeBoundInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.query-impact-timeline',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_evidence_excerpt',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '证据摘录', 'en-US': 'Evidence excerpt' },
    description:
      '读取某条情报在 asOf 时刻可对外展示的证据摘录（渲染安全：不含凭据、请求头与内部字段）。'
      + '返回字段：查询信封（`asOf`、`servedAt`、`caveats`、`evidenceRefs`、`sourceCoverage` 等）＋ `data` 里的 `evidenceRef`、`title`、`excerpt`、`sourceUrl`、`language`、`translated`；'
      + '`excerpt` 按 `maxExcerptChars` 与 `asOf` **截断**，不够就换一个更窄的引用再问，不许假设被截掉的尾巴。'
      + '取不到时的状态词：`excerpt` 缺席、`caveats` 带 `evidence-not-visible-as-of`——这说的是「那一刻这条证据看不到」，'
      + '**不是**「这条证据不存在」，也不许拿别处的记忆补写。'
      + '无引用怎么办：输入必须有 `asOf`，并至少给一个引用（`evidenceRefId` / `itemId` / `impactId` / `clusterId`）；'
      + '一个引用都不给时查不到具体证据（照旧回上面那条 caveat），**不按时间随便挑一条最近的说**。',
    inputSchema: marketIntelligenceEvidenceInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.get-evidence-excerpt',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_source_health',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情报源健康', 'en-US': 'Source health' },
    description:
      'Get intelligence source health summary visible at asOf. Health is per source and historical: a source that is unhealthy now may have been healthy at asOf, and the answer says which one it is.',
    inputSchema: marketIntelligenceTimeBoundInputSchema,
    outputSchema: marketIntelligenceQueryOutputSchema,
    handlerId: 'market-intelligence.get-source-health',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_operations_health',
    domain: 'operations',
    kind: 'read',
    title: { 'zh-CN': '运行健康', 'en-US': 'Operations health' },
    description:
      '读取本产品后台运行面的整体状态：已注册的调度数、正在运行的任务数、最近一次任务时间，以及是否存在需要关注的卡住状态，并附固定文案的 caveats。限制：它不回答单个源的健康与新鲜度——那由 get_source_health 按时间边界回答；也不返回日志正文或任何凭据。',
    inputSchema: operationsHealthInputSchema,
    outputSchema: operationsHealthOutputSchema,
    handlerId: 'market-intelligence.get-operations-health',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'list_intelligence_sources',
    domain: 'source-config',
    kind: 'read',
    title: { 'zh-CN': '情报源清单', 'en-US': 'Intelligence sources' },
    description:
      '列出一个安装里存在的情报源及其配置与凭据状态：是否启用、采集节奏、保留策略，以及 revision（配置修订号）。限制：返回的是投影，不含 profileId、credentialRef、sourceSpecificConfigJson 或任何密钥/掩码；credentialStatus 只有布尔值与最近校验时间。默认只列已启用的源，includeDisabled=true 才包含停用项；domain 按面板归属过滤为 dashboard 或 calendar。',
    inputSchema: listSourcesInputSchema,
    outputSchema: listSourcesOutputSchema,
    handlerId: 'market-intelligence.list-intelligence-sources',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_source_detail',
    domain: 'source-config',
    kind: 'read',
    title: { 'zh-CN': '情报源详情', 'en-US': 'Source detail' },
    description:
      '读取单个情报源的完整只读投影：配置、健康状态与凭据是否已保存（只有布尔值与最近校验时间），并带上源定义的说明、认证方式与需要用户填写的字段名。限制：未知 sourceId 返回 state=unavailable；不返回 profileId、credentialRef、sourceSpecificConfigJson、maskedPreview 或任何密钥，也不返回原始采集载荷。',
    inputSchema: sourceDetailInputSchema,
    outputSchema: sourceDetailOutputSchema,
    handlerId: 'market-intelligence.get-source-detail',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_intelligence_timeline',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '情报时间线', 'en-US': 'Intelligence timeline' },
    description:
      '读取情报时间线，可按时间范围、来源组、监控范围、方向、层级等过滤。view=timeline 使用事件时间线（limit 生效）；view=workspace 使用工作台时间线（filters 生效）。限制：只返回用户可见的投影，内部行 id、匹配内部结构与原始载荷不返回；没有条目时 state=empty，不补默认事件。',
    inputSchema: timelineInputSchema,
    outputSchema: timelineOutputSchema,
    handlerId: 'market-intelligence.get-intelligence-timeline',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  calendarQueryCapability,
  calendarStateCapability,
  {
    id: 'get_translation_status',
    domain: 'translation',
    kind: 'read',
    title: { 'zh-CN': '翻译状态', 'en-US': 'Translation status' },
    description:
      '读取翻译模块的只读状态：模块计数（待翻译/失败/已翻译、最近任务）、当前设置与目标语言，以及逐条翻译状态。限制：不返回翻译正文以外的内部记录，也不触发任何翻译；queued 为空的含义是当前没有待处理项，不是翻译已完成。',
    inputSchema: translationStatusInputSchema,
    outputSchema: translationStatusOutputSchema,
    handlerId: 'market-intelligence.get-translation-status',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  crossAssetSnapshotCapability,
  {
    id: 'get_latest_conclusion',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '最新已发布结论', 'en-US': 'Latest published conclusion' },
    description:
      '读取 asOf 时刻之前最新一条已发布分析或复盘的结论：方向、摘要、成立条件、推翻条件、反证与多周期方向。只读已发布的摘要与预测，不触发分析、不生成日报、不写库；asOf 之后发布的结论不会提前出现，没有已发布结论时返回 empty 和 no-published-conclusion，不用模板补写。',
    inputSchema: latestConclusionInputSchema,
    outputSchema: latestConclusionOutputSchema,
    handlerId: 'market-intelligence.get-latest-conclusion',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_daily_pulse',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '每日脉搏', 'en-US': 'Daily pulse' },
    description:
      '读取每日简报的六行读数：恐惧贪婪、BTC/ETH 资金费率、稳定币、BTC/ETH ETF 净流，以及过去 24 小时舆情摘要。每行带 available/stale/unavailable/source-disabled 状态、窗口与观测时间；缺失或未启用是明确状态，不用 0 或上一值补齐。只读取 asOf 时刻已有的数据，不生成日报、不写库、不触发采集。',
    inputSchema: dailyPulseInputSchema,
    outputSchema: dailyPulseOutputSchema,
    handlerId: 'market-intelligence.get-daily-pulse',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'describe_intelligence_capabilities',
    domain: 'operations',
    kind: 'discovery',
    title: { 'zh-CN': '能力清单', 'en-US': 'Capability discovery' },
    description:
      '列出本产品当前提供给 Agent 的能力（按域分组，含 id、类型、标题、说明与必填字段名），用于在调用前确认某个域有哪些工具可用。限制：只列出已注册的能力，不返回实现细节、handlerId 或任何凭据；可按 domain 过滤，未知域等同于空分组。',
    inputSchema: describeCapabilitiesInputSchema,
    outputSchema: describeCapabilitiesOutputSchema,
    handlerId: 'market-intelligence.describe-intelligence-capabilities',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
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
  operateMacroCalendarCapability,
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
    id: 'configure_cross_asset_interface',
    domain: 'cross-asset',
    kind: 'write',
    title: { 'zh-CN': '维护跨资产接口', 'en-US': 'Configure cross-asset interface' },
    description:
      '维护跨资产观察接口的租约与连通性，每次调用都会先请用户确认。动作：acquire 获取租约；renew、release、refresh 对一个 leaseId 续租、释放或刷新；test-interface 触发一次接口测试；cancel-test 取消正在运行的测试。限制：只返回状态枚举、leaseId、到期时间与逐资产 rest/ws 布尔值，不返回端点、URL、请求头或任何凭据；接口未启用或运行时不可用时返回 unavailable，不伪造成功。',
    inputSchema: configureCrossAssetInterfaceInputSchema,
    outputSchema: configureCrossAssetInterfaceOutputSchema,
    handlerId: 'market-intelligence.configure-cross-asset-interface',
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
