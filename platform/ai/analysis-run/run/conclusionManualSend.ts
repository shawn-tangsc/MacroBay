import type { NotificationApprovedLevel, NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { NotificationSubmitDelivery } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisSummary } from '../contracts/analysisOutput'
import { buildAnalysisConclusionRequest, type ConclusionPushBindings } from './conclusionPush'

/**
 * 读者在抽屉里点「发送到频道」：把**眼前那条结论**按自动推送**同一条路**再发一次。
 *
 * 触发来源分类与可读名由注入的能力钩子绑定给出；通知事件 id 与运行署名（`sourceAgentIdOfRun`）
 * 由产品装配注入。平台不 import 能力/产品。
 */

export type AnalysisConclusionSendReceipt =
  | Readonly<{
      kind: 'accepted'
      recordId: string
      levels: readonly NotificationApprovedLevel[]
      delivery?: AnalysisConclusionSendDelivery
    }>
  | Readonly<{ kind: 'rejected'; reason: string }>

export type AnalysisConclusionSendChannel = Readonly<{
  channelName?: string
  state: 'queued' | 'sent-accepted' | 'sent-unconfirmed' | 'failed'
  reason?: string
}>

export type AnalysisConclusionSendDelivery = Readonly<{
  pushState?: AnalysisConclusionSendChannel['state']
  pushReason?: string
  channels?: readonly AnalysisConclusionSendChannel[]
  suppressed?: readonly Readonly<{ level: string; reason: string }>[]
}>

export type AnalysisConclusionSendInput = Readonly<{ analysisRunId: string }>

export type AnalysisConclusionManualSendDeps = Readonly<{
  repository: Readonly<{
    getRun: (id: string) => AnalysisRun | undefined
    getSummaryForRun: (analysisRunId: string) => AnalysisSummary | undefined
    getSnapshot?: (id: string) => Readonly<{ asOf: string }> | undefined
  }>
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  now: () => string
  /** 能力钩子/文案/事件键绑定 + 运行署名（由产品装配注入）。 */
  bindings: ConclusionPushBindings & Readonly<{
    sourceAgentIdOfRun: (run: Readonly<{ authorBotId?: string | null; moduleId?: string | null }>) => string | undefined
  }>
}>

export type AnalysisConclusionSend = (input: AnalysisConclusionSendInput) => Promise<AnalysisConclusionSendReceipt>

export function createAnalysisConclusionManualSend(deps: AnalysisConclusionManualSendDeps): AnalysisConclusionSend {
  return async (input) => {
    if (deps.submit === undefined) return { kind: 'rejected', reason: 'submit-unavailable' }
    const run = deps.repository.getRun(input.analysisRunId)
    if (run === undefined) return { kind: 'rejected', reason: 'run-missing' }
    const summary = deps.repository.getSummaryForRun(run.id)
    const conclusion = summary?.conclusion
    if (summary === undefined || conclusion === undefined) return { kind: 'rejected', reason: 'conclusion-missing' }
    const clickAt = deps.now()
    const cutoff = deps.repository.getSnapshot?.(run.snapshotId)?.asOf ?? summary.createdAt
    const sourceAgentId = deps.bindings.sourceAgentIdOfRun(run)
    const request = {
      eventTypeId: deps.bindings.eventTypeId,
      ...(sourceAgentId === undefined ? {} : { sourceAgentId }),
      ...buildAnalysisConclusionRequest({
        summary: conclusion.summary,
        ...(conclusion.direction === undefined ? {} : { direction: conclusion.direction }),
        originModuleId: run.moduleId ?? null,
        originCategory: deps.bindings.triggerOriginOf({
          triggerKey: run.triggerKey,
          moduleId: run.moduleId ?? null
        })?.category,
        triggerKey: `manual:${run.eventGroupId}`,
        cutoff: `${cutoff}:${clickAt}`,
        occurredAt: clickAt,
        centerOnly: false
      }, deps.bindings)
    }
    const outcome = await deps.submit(request)
    if (outcome.kind === 'accepted') {
      const delivery = deliveryOf(outcome.delivery, outcome.suppressedLevels)
      return { kind: 'accepted', recordId: outcome.recordId, levels: outcome.levels, ...(delivery === undefined ? {} : { delivery }) }
    }
    if (outcome.kind === 'merged') {
      const delivery = deliveryOf(outcome.delivery, undefined)
      return { kind: 'accepted', recordId: outcome.recordId, levels: [], ...(delivery === undefined ? {} : { delivery }) }
    }
    if (outcome.kind === 'rejected') return { kind: 'rejected', reason: outcome.reason }
    return { kind: 'rejected', reason: outcome.kind }
  }
}

function deliveryOf(
  delivery: NotificationSubmitDelivery | undefined,
  suppressed: readonly Readonly<{ level: string; reason: string }>[] | undefined
): AnalysisConclusionSendDelivery | undefined {
  const push = delivery?.push
  const suppressedRows = suppressed === undefined || suppressed.length === 0
    ? undefined
    : suppressed.map((entry) => ({ level: entry.level, reason: entry.reason }))
  if (push === undefined && suppressedRows === undefined) return undefined
  return {
    ...(push === undefined
      ? {}
      : {
          pushState: push.state,
          ...(push.reason === undefined ? {} : { pushReason: push.reason }),
          ...(push.channels === undefined || push.channels.length === 0
            ? {}
            : {
                channels: push.channels.map((channel) => ({
                  ...(channel.channelName === undefined ? {} : { channelName: channel.channelName }),
                  state: channel.state,
                  ...(channel.reason === undefined ? {} : { reason: channel.reason })
                }))
              })
        }),
    ...(suppressedRows === undefined ? {} : { suppressed: suppressedRows })
  }
}
