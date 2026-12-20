import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelTaskResult, StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { WorkLogActivityStep } from '@platform/agent-hall/read/workLogActivity'
import {
  MARKET_ANALYSIS_ERROR_CODES,
  type AnalysisRun,
  type AnalysisSummary,
  type EvidenceSnapshot,
  type Prediction,
  type TimelineEntry
} from '@capabilities/briefing/browser'
import { analysisProfileTexts } from '@capabilities/briefing/browser'
import { resolveAnalysisProfileForTrigger } from '@capabilities/briefing/browser'
import { analysisInvocationPolicy as marketAnalysisInvocationPolicy } from '@platform/ai/analysis-run/run/invocationPolicy'
import { identityRuleForCheck, newsIdentityRejectionOf, newsIdentityRuleOf, settleNewsIdentity, withIdentityInParagraphs, withNewsIdentityLine } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'
import { defaultPushDiagnostic } from '@platform/ai/analysis-run/run/pushDiagnostics'
import { withFearGreedWork } from '@capabilities/sentiment'
import { formatUnsafeOutputRedaction } from './analysisOutputValidator'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import { lineFor, type AnalysisLine, type AnalysisLineContext, type AnalysisLineValidationResult } from './analysisLineRegistry'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import { sessionBriefForTriggerKey, slotInstantAtOrBefore, buildSessionOpenActionMessages, previousSessionOf } from '@capabilities/market-open'
import type { SignificanceSignal } from './significanceChangeMatcher'
import {
  ANALYSIS_CAPABILITY_IDENTITIES,
  frozenEvidenceForRun,
  isAnalysisCapabilityIdentityMatch,
  type AnalysisCapabilityIdentity,
  type FrozenRunEvidence
} from './analysisOrchestratorDeps'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { analysisCapabilityContributionFor, mergeAnalysisCapabilityHookContributions } from '@platform/ai/analysis-run/run/hookRegistry'
import { repairMessage } from '@platform/ai/analysis-run/prompt/analysisModelRepair'
import { resolveAnalysisNewsAnchor } from '@capabilities/intelligence'
import { resolveModelForRunGate } from '@platform/ai/analysis-run/run/modelResolution'
import type { AnalysisOrchestratorResult } from './analysisOrchestratorDeps'
import { createAnalysisRunEngine, type AnalysisRunDriver, type AnalysisRunEnginePorts } from '@platform/ai/analysis-run/run/engine'
import type { AnalysisCapabilityHookBase, AnalysisCapabilityHookContribution, AnalysisCapabilityHooks, AnalysisHookRegistry } from '@platform/ai/analysis-run/contracts/hooks'
import type { AnalysisValidationVerdict } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, selectAnalysisCapabilityHookBase } from '@platform/ai/analysis-run/run/hookRegistry'
import { createRunActivity } from '@platform/ai/analysis-run/run/activity'
import { workLogActorForTrigger } from '../store/workLogWritePoints'
import { logRulesNotApplicable } from '@platform/ai/analysis-run/run/runDiagnostics'
import { analysisRunOutcomesOf, decideAnalysisFailureNotice, type AnalysisFailureNoticeDecision } from '@platform/ai/analysis-run/run/failureNotices'
import { dshAnalysisAuthorFor } from '@platform/ai/analysis-run/run/dshAuthors'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis/analysisDshRoles'
import { runSessionPlanRound, sessionPlanGap } from '@capabilities/market-open'
import { dialogueFailureCodeOf, dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from './analysisSessionDialogueExecution'
import { completeAnalysisCall, completeSessionPlanCall } from '@platform/ai/analysis-run/run/callCompletion'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { newsRoundsWiringOf } from '@capabilities/intelligence'
import { newsRoundsFailureCodeOf, newsRoundsInvocationWithIo } from '@capabilities/intelligence'
import { dialogueTriggerInputsOf } from '@platform/ai/analysis-run/run/dialogueTriggerInputs'
import { parseSignalEvidence } from '../signals/moduleSignalEvidence'
import { sessionProfileIdForRun, sessionProfileOf } from './analysisSessionProfiles'
import { analysisContentRules, appendContentNotesToDataGaps } from '@platform/ai/analysis-run/run/contentNotes'
import { analysisRunLineOf, isGateExempt, type AnalysisRunLine } from './analysisTriggerSourcePolicy'

import type { AnalysisOrchestratorDeps } from './analysisOrchestratorDeps'

type InvocationResult = StructuredModelTaskResult<unknown>
type ReadyFrozen = Extract<FrozenRunEvidence, { state: 'ready' }>

export { analysisModelResolutionPolicy } from '@platform/ai/analysis-run/run/invocationPolicy'
export { analysisInvocationPolicy as marketAnalysisInvocationPolicy } from '@platform/ai/analysis-run/run/invocationPolicy'

export type { AnalysisOrchestratorResult } from './analysisOrchestratorDeps'

type OrchestratorRunContext = Readonly<{
  line: AnalysisLine
  lineContext: AnalysisLineContext
  profile: ReturnType<typeof resolveAnalysisProfileForTrigger>
  session: AnalysisSessionInput | undefined
  newsRule: ReturnType<typeof newsIdentityRuleOf>
  proseLanguage: AppLanguage | undefined
  isSessionOpenRun: boolean
  isCalendarEventRun: boolean
  isDialogueRun: boolean
  sessionProfileId: ReturnType<typeof sessionProfileIdForRun>
}>

type ProductAnalysisDriver = AnalysisRunDriver<ReadyFrozen, OrchestratorRunContext, AnalysisLineValidationResult>

function productAnalysisHooksOf(driver: ProductAnalysisDriver): readonly AnalysisCapabilityHooks[] {
  const hooksFor = (
    identity: AnalysisCapabilityIdentity,
    contribution: AnalysisCapabilityHookContribution | undefined
  ): AnalysisCapabilityHooks => {
    const productBase: AnalysisCapabilityHookBase = {
    matchTrigger: (input) => isAnalysisCapabilityIdentityMatch(identity, input, contribution)
      ? {
        capabilityId: identity.capabilityId,
        analysisKind: identity.analysisKind,
        analysisId: identity.analysisId,
        ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
      }
      : undefined,
    async buildSnapshot(input) {
      const frozen = await driver.freezeEvidence({ run: input.run })
      if (frozen.state === 'failed') throw new Error(frozen.failureCode)
      return frozen.frozen.withChange
    },
    async buildPrompt(input) {
      const frozen = await driver.freezeEvidence({ run: input.run })
      if (frozen.state === 'failed') throw new Error(frozen.failureCode)
      const prepared = await driver.prepareContext({ run: input.run, frozen: frozen.frozen })
      if (prepared.state === 'failed') throw new Error(prepared.errorCode)
      const messages = await driver.buildMessages({ run: input.run, frozen: frozen.frozen, context: prepared.context })
      return {
        profileId: prepared.context.lineContext.profile?.id,
        promptVersion: prepared.context.line.promptVersion,
        skillVersion: prepared.context.line.skillVersion,
        outputSchemaVersion: prepared.context.line.outputSchemaVersion,
        systemRules: prepared.context.newsRule === undefined ? [] : [prepared.context.newsRule.rule],
        sections: messages.map((message, index) => ({ id: `${message.role}-${index}`, text: String(message.content) })),
        outputContract: prepared.context.lineContext.profile?.text
      }
    },
    async validateOutput(input): Promise<AnalysisValidationVerdict<unknown>> {
      const frozen = await driver.freezeEvidence({ run: input.run })
      if (frozen.state === 'failed') {
        return { ok: false, errorCode: frozen.failureCode, detailCode: frozen.failureCode }
      }
      const prepared = await driver.prepareContext({ run: input.run, frozen: frozen.frozen })
      if (prepared.state === 'failed') {
        return { ok: false, errorCode: prepared.errorCode, detailCode: prepared.errorCode }
      }
      const verdict = driver.validateOutput({
        run: input.run,
        frozen: frozen.frozen,
        context: prepared.context,
        raw: JSON.stringify(input.output),
        settleContent: false
      })
      if (verdict.ok) {
        return {
          ok: true,
          output: verdict.value,
          ...(verdict.redactions === undefined ? {} : { redactions: verdict.redactions }),
          ...(verdict.notApplicable === undefined ? {} : { notApplicable: verdict.notApplicable })
        }
      }
      return {
        ok: false,
        errorCode: verdict.errorCode,
        detailCode: verdict.detail ?? verdict.rule ?? verdict.errorCode,
        ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
        ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
      }
    }
    }
    const selected = selectAnalysisCapabilityHookBase(productBase, contribution)
    return {
      capabilityId: identity.capabilityId,
      analysisKind: identity.analysisKind,
      analysisId: identity.analysisId,
      ...selected
    }
  }
  const base = ANALYSIS_CAPABILITY_IDENTITIES.map((identity) =>
    hooksFor(identity, analysisCapabilityContributionFor(identity, capabilityAnalysisHookContributions)))
  return mergeAnalysisCapabilityHookContributions(base, capabilityAnalysisHookContributions)
}

export function createAnalysisOrchestrator(
  deps: Readonly<AnalysisOrchestratorDeps>,
  options: Readonly<{ hookRegistry?: AnalysisHookRegistry }> = {}
): Readonly<{ run: (input: { analysisRunId: string; signal?: AbortSignal; significanceSignals?: readonly unknown[] }) => Promise<AnalysisOrchestratorResult> }> {
  const runActivity = createRunActivity(workLogActorForTrigger)
  const ports: AnalysisRunEnginePorts = {
    repository: deps.repository,
    invoke: deps.structuredModelInvocation,
    authorFor: (run) => deps.authorInvocationFor?.(run) ?? dshAnalysisAuthorFor(run),
    now: deps.now,
    timeZone: deps.timeZone,
    ...(deps.getLanguage === undefined ? {} : { getLanguage: deps.getLanguage }),
    ...(deps.networkReadiness === undefined ? {} : { networkReadiness: deps.networkReadiness }),
    ...(deps.recordRunModel === undefined ? {} : { recordRunModel: deps.recordRunModel }),
    ...(deps.recordRunAuthor === undefined ? {} : { recordRunAuthor: deps.recordRunAuthor }),
    activity: {
      begin: runActivity.begin,
      beat: (runId, step) => runActivity.beat(runId, step as WorkLogActivityStep),
      end: runActivity.end
    },
    termination: {
      isGateExempt,
      runLineOf: (triggerKey) => analysisRunLineOf(triggerKey),
      decideNotice: ({ runs, line }) => decideAnalysisFailureNotice({
        runs: analysisRunOutcomesOf(runs as readonly AnalysisRun[], analysisRunLineOf),
        line: line as AnalysisRunLine
      }),
      cancelledCode: MARKET_ANALYSIS_ERROR_CODES.cancelled,
      ...(deps.notifyManualFailure === undefined
        ? {}
        : {
          notifyManualFailure: (input) => deps.notifyManualFailure!({
            runId: input.runId,
            analysisKind: input.analysisKind as AnalysisRun['analysisKind'],
            failureCode: input.failureCode,
            failureDetailCode: input.failureDetailCode,
            occurredAt: input.occurredAt
          })
        }),
      ...(deps.notifyAnalysisNotice === undefined
        ? {}
        : { notifyAnalysisNotice: (input) => deps.notifyAnalysisNotice!({ decision: input.decision as AnalysisFailureNoticeDecision, occurredAt: input.occurredAt }) })
    },
    markers: {
      ruleNotApplicable: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
      storageFailed: 'MI_ANALYSIS_STORAGE_FAILED'
    },
    ...(deps.repository.analysisIo === undefined
      ? {}
      : {
        io: {
          begin: (input) => {
            const record = deps.repository.analysisIo?.begin({
              analysisRunId: input.runId,
              callIndex: input.callIndex,
              callKind: input.callKind as never,
              prompt: [...input.prompt],
              modelProviderId: input.modelProviderId,
              modelId: input.modelId,
              timeoutMs: input.timeoutMs
            })
            return record === undefined ? undefined : { id: record.id }
          },
          complete: (input) => {
            completeAnalysisCall(deps.repository.analysisIo?.complete, {
              id: input.id,
              ok: input.ok,
              callKind: input.callKind as never,
              ...(input.ok ? { output: input.output } : { errorCode: input.errorCode })
            })
          },
          completeTransportError: (input) => {
            deps.repository.analysisIo?.complete({
              id: input.id,
              outputStatus: 'transport-error',
              failureDetailCode: input.failureDetailCode
            })
          }
        }
      })
  }

  const driver: AnalysisRunDriver<ReadyFrozen, OrchestratorRunContext, AnalysisLineValidationResult> = {
    async resolveModelGate(input) {
      const gate = await resolveModelForRunGate(deps, input.run)
      return gate
    },
    async freezeEvidence(input) {
      const frozen = await frozenEvidenceForRun({
        run: input.run,
        repository: deps.repository,
        ...(deps.getLanguage === undefined ? {} : { getLanguage: deps.getLanguage })
      })
      return frozen.state === 'failed'
        ? { state: 'failed', failureCode: frozen.failureCode }
        : { state: 'ready', frozen }
    },
    async prepareContext(input) {
      const runRecord = input.run as AnalysisRun
      const { frozen } = input
      const { snapshot, withChange, facts, frozenEvidence, triggerFocus, proseLanguage } = frozen
      const line = lineFor(runRecord.analysisKind)
      const profile = resolveAnalysisProfileForTrigger(runRecord.triggerKey, analysisProfileTexts, runRecord.moduleId ?? null)
      const anchorResolution = resolveAnalysisNewsAnchor(deps.repository, runRecord)
      if (anchorResolution.state === 'unreadable') {
        return { state: 'failed', errorCode: MARKET_ANALYSIS_ERROR_CODES.triggerLedgerUnreadable, detail: 'trigger-ledger-unreadable' }
      }
      const newsAnchor = anchorResolution.anchor
      const triggeredNews = newsAnchor?.state === 'anchor' ? deps.readTriggeredNews?.(newsAnchor.itemId) : undefined
      const dshRole = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
      const isSessionOpenRun = dshRole?.zodiacKey === 'scheduledOpen'
      const isCalendarEventRun = dshRole?.zodiacKey === 'macro-calendar' || dshRole?.zodiacKey === 'calendarBroadcast'
      const sessionProfileId = sessionProfileIdForRun({ triggerKey: runRecord.triggerKey, zodiacKey: dshRole?.zodiacKey })
      const isDialogueRun = sessionProfileId !== undefined
      const lineContext: AnalysisLineContext = {
        timeZone: deps.timeZone(),
        ...(proseLanguage === undefined ? {} : { proseLanguage }),
        ...(profile === undefined ? {} : { profile }),
        trigger: {
          ...(runRecord.moduleId === undefined ? {} : { moduleId: runRecord.moduleId }),
          triggerKey: runRecord.triggerKey,
          ...(runRecord.triggerEventKey === undefined ? {} : { triggerEventKey: runRecord.triggerEventKey }),
          requireSessionPlan: false
        },
        ...(newsAnchor === undefined ? {} : { newsAnchor }),
        ...(triggeredNews === undefined ? {} : { triggeredNews })
      }
      const newsRule = newsIdentityRuleOf(withChange.facts ?? [], deps.timeZone(), proseLanguage ?? 'zh-CN', productSourceCatalogReader)
      const brief = sessionBriefForTriggerKey(runRecord.triggerKey)
      const openInstant = brief ? slotInstantAtOrBefore(brief.slot, new Date(runRecord.queuedAt), deps.timeZone()) : null
      const session = brief && openInstant ? { brief, openInstant } : undefined
      void snapshot; void facts; void frozenEvidence; void triggerFocus
      return {
        state: 'ok',
        context: {
          line, lineContext, profile, session, newsRule, proseLanguage, isSessionOpenRun, isCalendarEventRun, isDialogueRun, sessionProfileId
        }
      }
    },
    async buildMessages(input) {
      const runRecord = input.run as AnalysisRun
      const { frozen, context, authorInvocation } = input
      const { withChange, facts } = frozen
      const lineMessages = context.line.buildMessages({ ...withChange, facts }, (input.significanceSignals ?? []) as readonly SignificanceSignal[], context.session, {
        ...context.lineContext,
        ...(context.newsRule === undefined ? {} : { systemRules: [context.newsRule.rule], changeRule: context.newsRule.changeRule })
      })
      const dshMessages = (authorInvocation as { buildMessages?: (input: unknown) => readonly StructuredModelMessage[] } | undefined)?.buildMessages
      const role = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
      const slot = /^schedule\.(asia|europe|us)\.open$/u.exec(runRecord.triggerKey)?.[1]
      if (dshMessages === undefined) return lineMessages
      return [...dshMessages({
        task: {
          role: role?.zodiacKey ?? 'unknown',
          ...(slot === undefined ? {} : { slot }),
          asOf: withChange.asOf,
          ...(withChange.dataCutoff === undefined ? {} : { dataCutoff: withChange.dataCutoff }),
          language: frozen.proseLanguage ?? 'zh-CN',
          timeZone: deps.timeZone(),
          trigger: runRecord.triggerKey
        },
        facts: withChange.facts ?? [],
        evidenceRefs: withChange.evidenceRefs ?? [],
        ...(context.newsRule === undefined ? {} : { taskRules: [context.newsRule.rule] }),
        ...(context.isSessionOpenRun && deps.repository.listRuns !== undefined && deps.repository.getSnapshot !== undefined
          ? (() => {
            const previous = previousSessionOf(
              { id: runRecord.id, triggerKey: runRecord.triggerKey, queuedAt: runRecord.queuedAt, moduleId: runRecord.moduleId ?? null },
              deps.repository.listRuns!(),
              (id) => { const snap = deps.repository.getSnapshot!(id); return snap === undefined ? undefined : { asOf: snap.asOf, facts: snap.facts.map(f => ({ metric: f.metric, value: f.value, unit: f.unit, observedAt: f.observedAt })) } }
            )
            return previous === undefined ? {} : { previousSession: previous }
          })()
          : {})
      })]
    },
    async tryEarlyDialogue(input) {
      const runRecord = input.run as AnalysisRun
      const { frozen, context, authorInvocation, laneHeld } = input
      const signal = input.signal ?? new AbortController().signal
      const { withChange, proseLanguage } = frozen
      const model = input.model ? { providerId: input.model.providerId, modelId: input.model.modelId } : {}
      const newsTriggerItemId = (withChange as { trigger?: { itemId?: string } }).trigger?.itemId
      const newsEventKind = newsTriggerItemId === undefined ? undefined : deps.newsEventKindOf?.(newsTriggerItemId)
      const newsRounds = await newsRoundsWiringOf({
        run: runRecord,
        catalog: productSourceCatalogReader,
        vocabulary: analysisModelVocabulary,
        holdsConversationLane: laneHeld,
        authorInvocation: newsRoundsInvocationWithIo(authorInvocation, {
          runId: runRecord.id,
          ...(deps.repository.analysisIo === undefined ? {} : { io: deps.repository.analysisIo }),
          model,
          timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
        }),
        snapshot: withChange as never,
        ...(proseLanguage === undefined ? {} : { proseLanguage }),
        ...(deps.readingHistory === undefined ? {} : { readingHistory: deps.readingHistory }),
        ...(newsEventKind === undefined ? {} : { eventKind: newsEventKind }),
        ...(deps.newsBodyOf === undefined ? {} : { readArticleText: deps.newsBodyOf }),
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs,
        signal
      })
      if (newsRounds !== undefined) {
        if (!newsRounds.ok) {
          return { state: 'failed', errorCode: newsRoundsFailureCodeOf(newsRounds.errorCode), detail: newsRounds.detailCode ?? newsRounds.errorCode }
        }
        return {
          state: 'ok',
          validated: { ok: true, value: newsRounds.body as never, paragraphs: newsRounds.paragraphs, redactions: [], notApplicable: [], ...(newsRounds.audienceText === undefined ? {} : { audienceText: newsRounds.audienceText }) },
          invocation: { ok: true, output: newsRounds.body as never, providerId: 'dsh', modelId: 'news-rounds', trace: { taskId: runRecord.id, durationMs: 0 } }
        }
      }
      if (!(deps.sessionDialogue === true && context.isDialogueRun)) return undefined
      const profile = sessionProfileOf(context.sessionProfileId)
      const invoking = authorInvocation ?? deps.structuredModelInvocation
      const textInvoker = (invoking as { invokeText?: SessionDialogueExecutionInput['invokeText'] }).invokeText
      const triggerInputs = dialogueTriggerInputsOf(deps.repository, runRecord, context.isCalendarEventRun, parseSignalEvidence, profile.triggerBrief === true)
      const dialogue = await runSessionOpenDialogueForRun({
        runId: runRecord.id,
        asOf: withChange.asOf,
        facts: (withChange.facts ?? []) as never,
        evidenceRefs: withChange.evidenceRefs ?? [],
        language: proseLanguage ?? 'zh-CN',
        profile,
        timeZone: deps.timeZone,
        ...triggerInputs,
        ...(textInvoker === undefined ? {} : { invokeText: textInvoker }),
        ...(deps.repository.analysisIo === undefined ? {} : { io: deps.repository.analysisIo }),
        ...(model === undefined || model.providerId === undefined ? {} : { model: { providerId: model.providerId ?? null, modelId: model.modelId ?? null } }),
        signal,
        now: deps.now
      })
      if (dialogue.authorBotId !== undefined) deps.recordRunAuthor?.(runRecord.id, dialogue.authorBotId)
      if (dialogue.kind !== 'ok') {
        return { state: 'failed', errorCode: dialogueFailureCodeOf(dialogue.reason), detail: dialogueFailureDetailCodeOf(dialogue) }
      }
      const { value } = dialogueRecordOf({ dialogue, profile: sessionProfileOf(dialogue.profileId), repository: deps.repository, run: runRecord, facts: withChange.facts ?? [], observedAt: withChange.asOf })
      try {
        deps.onCapitalWorkCompleted?.({
          runId: runRecord.id,
          profileId: dialogue.profileId,
          triggerKey: runRecord.triggerKey,
          asOf: withChange.asOf,
          modelCalls: deps.repository.analysisIo?.readByRunId(runRecord.id).length ?? 0,
          facts: (withChange.facts ?? []) as never,
          narrative: (value as { sessionNarrative?: { direction?: string; confidence?: string } }).sessionNarrative ?? null
        })
      } catch {
        // 台账失败不许变成分析失败。
      }
      const withWork = withFearGreedWork(value, {
        profileId: sessionProfileOf(dialogue.profileId).id,
        run: runRecord,
        repository: deps.repository,
        sessionNarrative: value.sessionNarrative,
        asOf: withChange.asOf,
        facts: withChange.facts ?? [],
        caveats: withChange.caveats ?? [],
        questionIds: sessionProfileOf(dialogue.profileId).questions.map(question => question.id),
        answers: dialogue.answers,
        gaps: dialogue.gaps,
        selfReview: dialogue.selfReview
      })
      return {
        state: 'ok',
        validated: { ok: true, value: withWork, redactions: [], notApplicable: [] },
        invocation: { ok: true, output: value, providerId: 'dsh', modelId: 'dialogue', trace: { taskId: runRecord.id, durationMs: 0 } }
      }
    },
    validateOutput(input) {
      const { frozen, context } = input
      return context.line.validate(input.raw, frozen.frozenEvidence, frozen.triggerFocus, {
        ...context.lineContext,
        ...(context.newsRule === undefined ? {} : { identityLine: context.newsRule.identityLine }),
        ...(input.settleContent ? { settleContent: true } : {})
      })
    },
    isRepairable(errorCode, context) {
      return context.line.repairableRejections.has(errorCode)
    },
    isContentRule(rule) {
      return analysisContentRules.has(String(rule))
    },
    repairMessages(input) {
      if (input.failureCode !== undefined) return repairMessage({ errorCode: input.failureCode })
      const validated = input.validated
      if (validated !== undefined && !validated.ok) {
        return repairMessage({
          errorCode: validated.errorCode,
          ...(validated.rule === undefined ? {} : { rule: validated.rule }),
          ...(validated.detail === undefined ? {} : { detail: validated.detail })
        }, input.output)
      }
      return repairMessage({ errorCode: 'analysis-invalid-output-schema' }, input.output)
    },
    async finalizeValidation(input) {
      const runRecord = input.run as AnalysisRun
      const { frozen, context, invocation, authorInvocation } = input
      const signal = input.signal ?? new AbortController().signal
      let validated = input.validated
      const { withChange, facts, snapshot, proseLanguage } = frozen
      const validatedParagraphs = validated.ok && 'paragraphs' in validated ? validated.paragraphs : undefined
      const identityLine = validated.ok ? (validated.identityLine ?? context.newsRule?.identityLine) : undefined
      if (validated.ok && identityLine !== undefined && validatedParagraphs === undefined) {
        const value = validated.value as { paragraphs?: { summary?: string }; conclusion?: { summary?: string; [key: string]: unknown } }
        if (value.paragraphs !== undefined) {
          value.paragraphs = withIdentityInParagraphs(value.paragraphs, identityLine)
        } else if (value.conclusion !== undefined) {
          value.conclusion = { ...value.conclusion, summary: withNewsIdentityLine(value.conclusion.summary ?? '', identityLine) }
        }
      }
      const newsView = validated.ok && identityLine !== undefined ? {
        conclusion: { summary: validatedParagraphs?.summary ?? (validated.value as { conclusion?: { summary?: string } }).conclusion?.summary ?? '' },
        evidenceRefs: Array.isArray((validated.value as { evidenceRefs?: unknown }).evidenceRefs)
          ? (validated.value as { evidenceRefs: unknown[] }).evidenceRefs.filter((id): id is string => typeof id === 'string' && id.length > 0)
          : [(validated.value as { what?: { evidenceRefId?: string } }).what?.evidenceRefId].filter((id): id is string => typeof id === 'string' && id.length > 0)
      } : validated.ok ? validated.value : undefined
      const newsRuleForCheck = identityRuleForCheck(context.newsRule, validated.ok ? validated.identityLine : undefined)
      const newsProblem = newsView === undefined ? undefined : newsIdentityRejectionOf(newsRuleForCheck, newsView)
      if (newsProblem !== undefined && validated.ok) settleNewsIdentity(newsProblem, newsRuleForCheck?.identityLine, validated.value, runRecord.id)

      if (validated.ok && context.isSessionOpenRun && !input.dialogueUsed) {
        const first = validated.value as { conclusion?: { summary?: string; direction?: string }; directions?: readonly { direction: string; rationale?: string }[] }
        const callIndex = input.callsSpent + 1
        const planMessages = [...buildSessionOpenActionMessages({
          conclusion: { summary: first.conclusion?.summary ?? '', direction: first.conclusion?.direction ?? 'range' },
          direction: first.directions?.[0],
          historyGap: true,
          language: proseLanguage ?? 'zh-CN'
        })]
        const planIo = deps.repository.analysisIo?.begin({
          analysisRunId: runRecord.id, callIndex, callKind: 'session-plan', prompt: planMessages,
          modelProviderId: input.model?.providerId ?? null, modelId: input.model?.modelId ?? null,
          timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
        })
        const plan = await runSessionPlanRound({
          messages: planMessages,
          invoke: (request) => (authorInvocation ?? deps.structuredModelInvocation).invoke(request as never) as never,
          taskId: runRecord.id,
          timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs,
          signal,
          model: input.model === null ? {} : { providerId: input.model.providerId, modelId: input.model.modelId },
          now: Date.now
        })
        if (planIo) completeSessionPlanCall(deps.repository.analysisIo?.complete, { id: planIo.id, kind: plan.kind })
        if (plan.kind === 'rejected') {
          return { state: 'failed', status: 'invalid-output', errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, detail: 'shape:sessionPlan' }
        }
        ;(validated.value as { sessionPlan?: unknown }).sessionPlan = plan.kind === 'merged' ? plan.sessionPlan : sessionPlanGap
        console.log(JSON.stringify({
          marker: 'MI_ANALYSIS_SESSION_PLAN', analysisRunId: runRecord.id,
          ok: plan.kind === 'merged', ms: plan.ms,
          ...(plan.kind === 'gap' ? { errorCode: plan.errorCode } : {})
        }))
      }
      if (!validated.ok) {
        console.log(JSON.stringify({
          marker: 'MI_ANALYSIS_OUTPUT_REJECTED',
          analysisRunId: runRecord.id,
          errorCode: validated.errorCode,
          rule: validated.rule ?? null,
          detail: validated.detail ?? null
        }))
        return { state: 'failed', status: 'invalid-output', errorCode: validated.errorCode, detail: validated.detail ?? validated.rule ?? validated.errorCode }
      }
      const contentNotes = validated.contentNotes
      if (contentNotes !== undefined && contentNotes.length > 0) {
        const value = validated.value as { conclusion?: { dataGaps?: readonly string[] } }
        if (value.conclusion !== undefined) {
          validated = {
            ...validated,
            value: {
              ...(validated.value as Record<string, unknown>),
              conclusion: appendContentNotesToDataGaps(value.conclusion, contentNotes, proseLanguage ?? 'zh-CN')
            }
          }
        }
        console.log(JSON.stringify({
          marker: 'MI_ANALYSIS_CONTENT_NOTE',
          analysisRunId: runRecord.id,
          rules: contentNotes.map((note) => note.rule)
        }))
      }
      if (validated.redactions.length > 0) console.log(formatUnsafeOutputRedaction(runRecord.id, validated.redactions))
      logRulesNotApplicable(runRecord.id, validated.notApplicable ?? [])
      void withChange; void facts; void snapshot
      return { state: 'ok', validated }
    },
    async persist(input) {
      const runRecord = input.run as AnalysisRun
      const { frozen, context, validated } = input
      const validatedParagraphs = validated.ok && 'paragraphs' in validated ? validated.paragraphs : undefined
      await context.line.persist(runRecord, validated.ok ? validated.value : undefined, {
        ...(validatedParagraphs === undefined ? {} : { paragraphs: validatedParagraphs }),
        repository: deps.repository,
        snapshot: frozen.snapshot,
        now: deps.now(), timeZone: deps.timeZone(),
        idFactory: deps.idFactory,
        ...(context.proseLanguage === undefined ? {} : { proseLanguage: context.proseLanguage }),
        ...(validated.ok && validated.identityLine !== undefined ? { identityLine: validated.identityLine } : {}),
        ...(deps.recordDragonHall === undefined ? {} : { recordDragonHall: deps.recordDragonHall }),
        ...(deps.recordNewsDeepReview === undefined ? {} : { recordNewsDeepReview: deps.recordNewsDeepReview }),
        ...(deps.recordNewsMaterials === undefined ? {} : { recordNewsMaterials: deps.recordNewsMaterials }),
        ...(deps.notifyNewsArrivalFromMaterials === undefined ? {} : { notifyNewsArrivalFromMaterials: deps.notifyNewsArrivalFromMaterials }),
        ...(deps.notifyAnalysisConclusion === undefined ? {} : { notifyAnalysisConclusion: deps.notifyAnalysisConclusion }),
        ...(deps.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: deps.newsPushMagnitudeOf }),
        logPushDiagnostic: deps.logPushDiagnostic ?? defaultPushDiagnostic
      })
    }
  }

  if (options.hookRegistry !== undefined) {
    for (const hooks of productAnalysisHooksOf(driver)) options.hookRegistry.register(hooks)
  }
  return createAnalysisRunEngine(ports, driver)
}

export function createProductAnalysisHookRegistry(): AnalysisHookRegistry {
  return createAnalysisHookRegistry()
}
