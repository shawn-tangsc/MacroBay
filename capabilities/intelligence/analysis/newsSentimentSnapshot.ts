import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { SnapshotTrigger } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_ERROR_CODES, type MarketAnalysisContextAvailable } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { collectWebEvidence, webEvidenceQueryOf, withWebEvidence } from '@platform/ai/analysis-run/evidence/webEvidence'

import { appendAnalysisEventEvidence } from './analysisEventEvidence'
import { appendAnalysisNewsSentiment, newsSentimentSince } from './analysisNewsSentimentEvidence'
import { resolveAnalysisNewsAnchor } from './analysisNewsAnchor'
import { triggeredNewsForFreeze } from './analysisTriggeredNewsFact'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import {
  buildNewsAnalysisContext,
  type IntelligenceRuntimePorts,
  type IntelligenceRuntimeReads
} from './newsSentimentSnapshotContext'

export type {
  IntelligenceNewsReadPorts,
  IntelligenceRuntimePorts,
  IntelligenceRuntimeReads,
  NewsSentimentSnapshotWebEvidence
} from './newsSentimentSnapshotContext'

/**
 * 新闻档 `buildSnapshot`（§4.1.14 裁定 C）：经本能力 + dependsOn 公开入口组装证据快照。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureIntelligenceRuntime(ports)` 注入一次；
 * 没配就抛 `analysis-read-runtime-unconfigured`，绝不静默返回空快照。流程照产品
 * `prepareMarketAnalysisSnapshot`：读条目 → 建五域上下文 → 事件证据 → 窗口舆情 →
 * 触发条目事实 → 可选联网取证 → 平台 `prepareSnapshot` 算哈希；最后按产品冻结口径
 * 排序事实/引用/缺口并重算 `snapshotHash`（触发指针不进哈希）。
 */

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

let configuredRuntime: IntelligenceRuntimePorts | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureIntelligenceRuntime(ports: IntelligenceRuntimePorts | undefined): void {
  configuredRuntime = ports
}

export function intelligenceRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

/** 触发这次运行的新闻条目：装配给了直接解析器就用它，否则按运行账本锚点解析（信号触发路径）。 */
function triggeredItemIdOf(reads: IntelligenceRuntimeReads, run: AnalysisRunContext['run']): string | undefined {
  const direct = reads.repository.triggeredItemIdOf?.(run)
  if (direct !== undefined) return direct
  const resolution = resolveAnalysisNewsAnchor({
    ...(reads.repository.triggerOf === undefined ? {} : { triggerOf: reads.repository.triggerOf }),
    ...(reads.repository.latestNewsSentimentByStoryKey === undefined
      ? {}
      : { latestNewsSentimentByStoryKey: reads.repository.latestNewsSentimentByStoryKey })
  }, { id: run.id, moduleId: run.moduleId ?? null })
  if (resolution.state === 'unreadable') throw new Error(MARKET_ANALYSIS_ERROR_CODES.triggerLedgerUnreadable)
  return resolution.anchor?.state === 'anchor' ? resolution.anchor.itemId : undefined
}

export async function buildNewsSentimentSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const reads = runtime.reads
  const eventGroupId = input.run.eventGroupId
  const asOf = input.now
  const triggeredItemId = triggeredItemIdOf(reads, input.run)

  const prepared = await prepareSnapshot<MarketAnalysisContextAvailable, SnapshotTrigger, IntelligenceItem>({
    listSnapshots: groupId => reads.repository.listSnapshots(groupId),
    readItems: ({ triggeredItemId: itemId }) => {
      if (itemId !== undefined && reads.readItem !== undefined) {
        const read = reads.readItem.read(itemId)
        return read.state === 'not-found' ? [] : [read.item]
      }
      return reads.listItems()
    },
    buildContext: async ({ eventGroupId: groupId, asOf: contextAsOf }) => {
      try {
        return await buildNewsAnalysisContext(reads, { eventGroupId: groupId, asOf: contextAsOf })
      } catch (error) {
        return { state: 'unavailable', errorCode: error instanceof Error ? error.message : MARKET_ANALYSIS_ERROR_CODES.contextTooLarge }
      }
    },
    validateContext: context => reads.repository.getEventGroup(context.eventGroupId) === undefined
      ? { state: 'unavailable', errorCode: MARKET_ANALYSIS_ERROR_CODES.eventGroupNotFound }
      : undefined,
    enrichEventEvidence: async (context) => {
      const group = reads.repository.getEventGroup(context.eventGroupId)
      return group === undefined
        ? context
        : appendAnalysisEventEvidence(context, group, reads.evidence, reads.listRevisions)
    },
    enrichNewsSentiment: async (context, { previousAsOf, asOf: contextAsOf }) => {
      const since = newsSentimentSince(reads.repository.listRuns(), previousAsOf)
      return appendAnalysisNewsSentiment(
        context,
        reads.evidence,
        reads.queryNewsSentiment,
        { timeZone: input.timeZone, asOf: contextAsOf, ...(since === undefined ? {} : { since }) },
        reads.listRevisions
      )
    },
    enrichTriggeredNews: async (context, { triggeredItemId: itemId, asOf: contextAsOf, items }) => triggeredNewsForFreeze(context, {
      ...(itemId === undefined ? {} : { triggeredItemId: itemId }),
      items,
      verdict: itemId === undefined ? undefined : reads.latestNewsSentiment(itemId, contextAsOf),
      query: reads.evidence,
      listRevisions: reads.listRevisions
    }),
    enrichWebEvidence: async (context) => {
      const web = reads.webEvidence
      if (web === undefined) return context
      const outcome = await collectWebEvidence({
        query: webEvidenceQueryOf(context.facts as readonly { metric: string; value: unknown; subject?: string }[]),
        lookup: web.lookup,
        asOf: context.asOf,
        now: web.now,
        ...(web.timeoutMs === undefined ? {} : { timeoutMs: web.timeoutMs })
      })
      return withWebEvidence(context, outcome)
    }
  }, {
    eventGroupId,
    asOf,
    ...(triggeredItemId === undefined ? {} : { triggeredItemId })
  })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  const context = prepared.context
  const facts = [...context.facts].sort((left, right) =>
    left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId))
  const missingDomains = [...context.missingDomains].sort()
  const caveats = [...context.caveats].sort()
  const evidenceRefs = [...context.evidenceRefs].sort((left, right) =>
    left.evidenceRefId.localeCompare(right.evidenceRefId))
  const snapshotHash = buildAnalysisSnapshotHash({
    profileId: context.profileId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    facts,
    missingDomains,
    caveats,
    evidenceRefs
  })
  return Object.freeze({
    id: runtime.idFactory(),
    schemaVersion: runtime.schemaVersion,
    eventGroupId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    snapshotHash,
    profileId: context.profileId,
    facts,
    missingDomains,
    caveats,
    evidenceRefs,
    sourceHealth: [...context.sourceHealth],
    ...(prepared.trigger === undefined ? {} : { trigger: prepared.trigger }),
    createdAt: runtime.now(),
    policyVersion: runtime.policyVersion
  })
}
