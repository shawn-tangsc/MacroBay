import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { searchReleaseValueInputSchema, searchReleaseValueOutputSchema } from './releaseLookupSchemas'
import { releaseValueLookupTool } from '../release-lookup/releaseValueLookupPort'

/**
 * `search_release_value`（2026-12-07）：人工追问 / 现场核数时，去网上核某一期那一测度的读数。
 *
 * 一处概念（入参、产出、三档结论、边界）单独成文件，与 `dashboardFactCapabilities` 同一个做法。
 *
 * 它不是自动回补链的一环：日历侧的自动回补由服务函数直调、不经模型。
 */
type EventWatchReleaseLookupTool = IntelligenceAgentCapability & CapabilityToolDeclaration

export const releaseLookupCapabilities: readonly EventWatchReleaseLookupTool[] = Object.freeze([
  {
    id: 'search_release_value',
    domain: 'calendar',
    kind: 'read',
    title: { 'zh-CN': '网上核某一期读数', 'en-US': 'Look up one release value' },
    description:
      '日历上某一场发布「该有值却没有」时（实际值 / 前值 / 预期缺一个），按国家、指标码、期次、发布日与缺的那个测度去网上找回那一条：'
      + '返回一条带网址与原文片段的证据，或一个不可得理由。四条核对不过即不可得——同一期次、同一测度、给得出可打开的网址、片段里逐字包含那个数。'
      + 'state=found 时 evidence.value 用原文写法，domain 由 url 派生；state=unavailable 时 reason 是闭集'
      + '（not-found 是搜过没有；period-mismatch / metric-mismatch 是查错了地方；conflicting-sources 是两个源给了两个数），'
      + '这些理由不许合并成一句「失败」；state=no-means 表示这台机器此刻没有检索口子，那不是「网上没有」，别重试也别编。'
      + '限制：只读，不写日历、不改设置；它不做估算，找不到就回答找不到；不许拿上一期或别的测度的数顶替。',
    inputSchema: searchReleaseValueInputSchema,
    outputSchema: searchReleaseValueOutputSchema,
    // 一次外部检索最多 10 秒（超时值与工具身份同源，取读能力上限）：超过按这一轮没找到处理，交给下一轮。
    handlerId: releaseValueLookupTool.handlerId,
    // 保留现网 handlerId 后缀（search-release-value）。
    handlerKey: 'search-release-value',
    schemaVersion: 1,
    readOnly: true,
    requiresTemporalBoundary: false,
    requiresApproval: 'never',
    timeoutMs: releaseValueLookupTool.timeoutMs,
    maxOutputBytes: 64 * 1024
  }
])

export const searchReleaseValueTool = releaseLookupCapabilities[0]!
