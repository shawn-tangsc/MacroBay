import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelMessage, StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'
import { persistRunWithDiagnostics, type AnalysisDiagnosticMarkers } from './diagnostics'
import { resolveAnalysisRunFailureDetail } from './failureDetail'
import { analysisInvocationPolicy, mapInvocationError } from './invocationPolicy'
import { claimAnalysisRun, runAnalysisLifecycle, type AnalysisRunLifecycleInput, type AnalysisRunLogRow } from './lifecycle'
import { createRunTermination, type AnalysisOrchestratorResult } from './termination'
import { analysisUpstreamRetryPolicy, decideUpstreamRetry, waitForRetry } from './upstreamRetry'

export type AnalysisInvocationResult = StructuredModelTaskResult<unknown>

export type AnalysisValidationBase = Readonly<{
  ok: boolean
  errorCode?: string
  rule?: string
  detail?: string
}>

export type AnalysisIoHandle = Readonly<{ id: string }>

export type AnalysisRunEngineIo = Readonly<{
  begin(input: Readonly<{
    runId: string
    callIndex: number
    callKind: string
    prompt: readonly StructuredModelMessage[]
    modelProviderId: string | null
    modelId: string | null
    timeoutMs: number
  }>): AnalysisIoHandle | undefined
  complete(input: Readonly<{
    id: string
    ok: boolean
    callKind: string
    output?: unknown
    errorCode?: string
  }>): void
  completeTransportError(input: Readonly<{ id: string; failureDetailCode: string }>): void
}>

export type AnalysisRunEngineRepository = Readonly<{
  getRun(id: string): AnalysisRun | undefined
  claimRun(id: string, startedAt: string, onClaimed?: () => void): boolean
  runLogRowFor?: (runId: string, status: 'running') => AnalysisRunLogRow | undefined
  updateRunStatus(input: {
    id: string
    status: AnalysisRun['status']
    completedAt?: string
    failureCode?: string
    failureDetailCode?: string
  }): boolean
  listRuns?: () => readonly AnalysisRun[]
  retry?: Readonly<{
    usedOn: (triggerKey: string, nowIso: string) => string | null
    claim: (runId: string, nowIso: string) => boolean
    record: (runId: string, result: 'succeeded' | 'failed' | 'cancelled') => void
  }>
}>

export type AnalysisRunEnginePorts = Readonly<{
  repository: AnalysisRunEngineRepository
  invoke: Pick<StructuredModelInvocationService, 'invoke'>
  authorFor?: (run: AnalysisRun) => Pick<StructuredModelInvocationService, 'invoke'> | undefined
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  networkReadiness?: Readonly<{ wait: () => Promise<'ready' | 'not-ready'> }>
  recordRunModel?: (runId: string, model: Readonly<{ providerId: string; modelId: string }>) => void
  recordRunAuthor?: (runId: string, botId: string) => void
  activity: Readonly<{
    begin: (run: AnalysisRun) => void
    beat: (runId: string, step: string) => void
    end: (runId: string) => void
  }>
  termination: Readonly<{
    isGateExempt: (triggerKey: string) => boolean
    runLineOf: (triggerKey: string) => string
    decideNotice: (input: Readonly<{ runs: readonly AnalysisRun[]; line: string }>) => unknown
    notifyManualFailure?: (input: Readonly<{
      runId: string
      analysisKind: string
      failureCode: string
      failureDetailCode: string
      occurredAt: string
    }>) => Promise<void>
    notifyAnalysisNotice?: (input: Readonly<{ decision: unknown; occurredAt: string }>) => Promise<void>
    cancelledCode: string
  }>
  markers: AnalysisDiagnosticMarkers
  io?: AnalysisRunEngineIo
}>

export type AnalysisRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
> = Readonly<{
  resolveModelGate(input: { run: AnalysisRun }): Promise<
    | Readonly<{ state: 'proceed'; model: Readonly<{ providerId: string; modelId: string }> | null }>
    | Readonly<{ state: 'refused'; code: string; detail?: string }>
  >
  freezeEvidence(input: { run: AnalysisRun }): Promise<
    | Readonly<{ state: 'ready'; frozen: TFrozen }>
    | Readonly<{ state: 'failed'; failureCode: string }>
  >
  prepareContext(input: { run: AnalysisRun; frozen: TFrozen }): Promise<
    | Readonly<{ state: 'ok'; context: TContext }>
    | Readonly<{ state: 'failed'; errorCode: string; detail?: string }>
  >
  buildMessages(input: {
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    authorInvocation?: Pick<StructuredModelInvocationService, 'invoke'>
    significanceSignals?: readonly unknown[]
  }): Promise<readonly StructuredModelMessage[]>
  tryEarlyDialogue?(input: {
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    authorInvocation?: Pick<StructuredModelInvocationService, 'invoke'>
    laneHeld: boolean
    signal?: AbortSignal
    model: Readonly<{ providerId: string; modelId: string }> | null
    significanceSignals?: readonly unknown[]
  }): Promise<
    | Readonly<{ state: 'ok'; validated: TValidation; invocation: AnalysisInvocationResult }>
    | Readonly<{ state: 'failed'; status?: 'failed' | 'invalid-output'; errorCode: string; detail?: string }>
    | undefined
  >
  validateOutput(input: {
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    raw: string
    settleContent: boolean
  }): TValidation | Promise<TValidation>
  isRepairable(errorCode: string, context: TContext): boolean
  isContentRule(rule: string): boolean
  repairMessages(input: Readonly<{
    failureCode?: string
    validated?: TValidation
    output?: unknown
  }>): readonly StructuredModelMessage[]
  finalizeValidation(input: {
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    validated: TValidation
    invocation: AnalysisInvocationResult
    authorInvocation?: Pick<StructuredModelInvocationService, 'invoke'>
    callsSpent: number
    dialogueUsed: boolean
    model: Readonly<{ providerId: string; modelId: string }> | null
    signal?: AbortSignal
  }): Promise<
    | Readonly<{ state: 'ok'; validated: TValidation }>
    | Readonly<{ state: 'failed'; status?: 'failed' | 'invalid-output'; errorCode: string; detail?: string }>
  >
  persist(input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    validated: TValidation
  }>): Promise<void>
}>

export function createAnalysisRunEngine<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
>(
  ports: AnalysisRunEnginePorts,
  driver: AnalysisRunDriver<TFrozen, TContext, TValidation>
): Readonly<{ run: (input: AnalysisRunLifecycleInput) => Promise<AnalysisOrchestratorResult> }> {
  const terminate = createRunTermination({
    repository: ports.repository,
    now: ports.now,
    isGateExempt: ports.termination.isGateExempt,
    runLineOf: ports.termination.runLineOf,
    decideNotice: ports.termination.decideNotice,
    cancelledCode: ports.termination.cancelledCode,
    ...(ports.termination.notifyManualFailure === undefined ? {} : { notifyManualFailure: ports.termination.notifyManualFailure }),
    ...(ports.termination.notifyAnalysisNotice === undefined ? {} : { notifyAnalysisNotice: ports.termination.notifyAnalysisNotice })
  })
  const cancel = (id: string): AnalysisOrchestratorResult => {
    ports.activity.end(id)
    return terminate.cancel(id)
  }
  const fail = (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string): Promise<AnalysisOrchestratorResult> => {
    ports.activity.end(id)
    return terminate.fail(id, status, errorCode, failureDetailCode)
  }

  async function runClaimed(
    input: AnalysisRunLifecycleInput,
    runRecord: AnalysisRun,
    authorInvocation: Pick<StructuredModelInvocationService, 'invoke'> | undefined,
    laneHeld: boolean
  ): Promise<AnalysisOrchestratorResult> {
    const startedAt = ports.now()
    const claimed = claimAnalysisRun({
      run: runRecord,
      startedAt,
      claimRun: ports.repository.claimRun,
      ...(ports.repository.runLogRowFor === undefined ? {} : { runLogRowFor: ports.repository.runLogRowFor }),
      onBeginActivity: ports.activity.begin
    })
    if (!claimed) return { status: 'failed', errorCode: 'analysis-run-not-available' }
    if (input.signal?.aborted) return cancel(runRecord.id)
    const signal = input.signal ?? new AbortController().signal

    if (ports.networkReadiness) {
      const readiness = await ports.networkReadiness.wait()
      if (readiness === 'not-ready') return fail(runRecord.id, 'failed', ANALYSIS_ERROR_CODES.providerError, 'network-not-ready')
    }

    const gate = authorInvocation === undefined ? await driver.resolveModelGate({ run: runRecord }) : undefined
    if (gate?.state === 'refused') return fail(runRecord.id, 'failed', gate.code, gate.detail)
    const runModel = gate?.state === 'proceed' ? gate.model : null
    if (runModel && (runRecord.modelProviderId !== runModel.providerId || runRecord.modelId !== runModel.modelId)) {
      ports.recordRunModel?.(runRecord.id, runModel)
    }

    ports.activity.beat(runRecord.id, 'preparing')
    const frozenOutcome = await driver.freezeEvidence({ run: runRecord })
    if (frozenOutcome.state === 'failed') return fail(runRecord.id, 'failed', frozenOutcome.failureCode)
    const frozen = frozenOutcome.frozen
    const prepared = await driver.prepareContext({ run: runRecord, frozen })
    if (prepared.state === 'failed') return fail(runRecord.id, 'failed', prepared.errorCode, prepared.detail)
    const context = prepared.context

    let invocation: AnalysisInvocationResult | undefined
    let validated: TValidation | undefined
    let callsSpent = 0
    let nextCallKind: 'initial' | 'repair' | 'transport-retry' = 'initial'
    let retried = false
    let repaired = false
    let contentAsked = false
    let settleContent = false

    const early = driver.tryEarlyDialogue === undefined
      ? undefined
      : await driver.tryEarlyDialogue({
        run: runRecord,
        frozen,
        context,
        ...(authorInvocation === undefined ? {} : { authorInvocation }),
        laneHeld,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        model: runModel,
        ...(input.significanceSignals === undefined ? {} : { significanceSignals: input.significanceSignals })
      })
    if (early !== undefined && early.state === 'failed') {
      return fail(runRecord.id, early.status ?? 'failed', early.errorCode, early.detail)
    }
    const dialogueUsed = early !== undefined
    if (early !== undefined) {
      validated = early.validated
      invocation = early.invocation
      callsSpent = analysisUpstreamRetryPolicy.maximumCallsPerRun
    } else {
      let messages = [...await driver.buildMessages({
        run: runRecord,
        frozen,
        context,
        ...(authorInvocation === undefined ? {} : { authorInvocation }),
        ...(input.significanceSignals === undefined ? {} : { significanceSignals: input.significanceSignals })
      })]
      while (callsSpent < analysisUpstreamRetryPolicy.maximumCallsPerRun) {
        if (signal.aborted) return cancel(runRecord.id)
        callsSpent += 1
        const callKind = nextCallKind
        const ioRecord = ports.io?.begin({
          runId: runRecord.id,
          callIndex: callsSpent,
          callKind,
          prompt: messages,
          modelProviderId: runModel?.providerId ?? null,
          modelId: runModel?.modelId ?? null,
          timeoutMs: analysisInvocationPolicy.modelTimeoutMs
        })
        try {
          ports.activity.beat(runRecord.id, 'analyzing')
          const invoking = authorInvocation ?? ports.invoke
          invocation = await invoking.invoke({
            taskId: runRecord.id,
            messages: [...messages],
            timeoutMs: analysisInvocationPolicy.modelTimeoutMs,
            abortSignal: signal,
            ...(runModel === null ? {} : { providerId: runModel.providerId, modelId: runModel.modelId }),
            parse: (value: unknown) => value
          })
        } catch {
          if (ioRecord) ports.io?.completeTransportError({ id: ioRecord.id, failureDetailCode: 'provider-other' })
          return fail(runRecord.id, 'failed', ANALYSIS_ERROR_CODES.providerError, 'provider-other')
        }
        if (invocation.trace.providerId === 'dsh' && typeof invocation.trace.modelId === 'string') {
          ports.recordRunAuthor?.(runRecord.id, invocation.trace.modelId)
        }
        if (ioRecord) {
          ports.io?.complete({
            id: ioRecord.id,
            ok: invocation.ok,
            callKind,
            ...(invocation.ok ? { output: invocation.output } : { errorCode: invocation.errorCode })
          })
        }
        if (!invocation.ok) {
          if (invocation.errorCode === 'cancelled') return cancel(runRecord.id)
          const failureCode = mapInvocationError(invocation.errorCode)
          const failureDetailCode = resolveAnalysisRunFailureDetail({
            failureCode,
            providerFailure: {
              errorCode: invocation.errorCode,
              durationMs: invocation.trace.durationMs,
              ...(invocation.httpStatus === undefined ? {} : { httpStatus: invocation.httpStatus }),
              ...(invocation.transportErrorKind === undefined ? {} : { transportErrorKind: invocation.transportErrorKind })
            }
          })
          if (failureDetailCode === 'upstream-aborted' && !retried && ports.repository.retry) {
            const decision = decideUpstreamRetry({
              failureDetailCode,
              callsSpent,
              lastRetryAt: ports.repository.retry.usedOn(runRecord.triggerKey, ports.now()),
              now: ports.now()
            })
            if (decision.retry && ports.repository.retry.claim(runRecord.id, ports.now())) {
              retried = true
              const waited = await waitForRetry(analysisUpstreamRetryPolicy.backoffMs, signal)
              if (waited === 'cancelled') {
                ports.repository.retry.record(runRecord.id, 'cancelled')
                return cancel(runRecord.id)
              }
              nextCallKind = 'transport-retry'
              continue
            }
          }
          const repairable = invocation.errorCode === 'invalid-json'
          if (!repairable || repaired || callsSpent >= analysisUpstreamRetryPolicy.maximumCallsPerRun) {
            if (retried) ports.repository.retry?.record(runRecord.id, 'failed')
            return fail(runRecord.id, 'failed', failureCode, failureDetailCode)
          }
          repaired = true
          nextCallKind = 'repair'
          messages = [...messages, ...driver.repairMessages({ failureCode: ANALYSIS_ERROR_CODES.invalidJson })]
          continue
        }
        validated = await driver.validateOutput({
          run: runRecord,
          frozen,
          context,
          raw: JSON.stringify(invocation.output),
          settleContent
        })
        if (!validated.ok && driver.isContentRule(String(validated.rule ?? '')) && !contentAsked
          && callsSpent < analysisUpstreamRetryPolicy.maximumCallsPerRun) {
          contentAsked = true
          nextCallKind = 'repair'
          messages = [...messages, ...driver.repairMessages({ validated, output: invocation.output })]
          continue
        }
        if (!validated.ok && driver.isContentRule(String(validated.rule ?? '')) && contentAsked && !settleContent) {
          settleContent = true
          validated = await driver.validateOutput({
            run: runRecord,
            frozen,
            context,
            raw: JSON.stringify(invocation.output),
            settleContent: true
          })
        }
        if (validated.ok) break
        if (repaired || callsSpent >= analysisUpstreamRetryPolicy.maximumCallsPerRun || !driver.isRepairable(validated.errorCode ?? '', context)) break
        nextCallKind = 'repair'
        messages = [...messages, ...driver.repairMessages({ validated, output: invocation.output })]
      }
    }
    if (!invocation?.ok || !validated) return fail(runRecord.id, 'failed', ANALYSIS_ERROR_CODES.providerError, 'provider-other')

    const finalized = await driver.finalizeValidation({
      run: runRecord,
      frozen,
      context,
      validated,
      invocation,
      callsSpent,
      dialogueUsed,
      model: runModel,
      ...(authorInvocation === undefined ? {} : { authorInvocation }),
      ...(input.signal === undefined ? {} : { signal: input.signal })
    })
    if (finalized.state === 'failed') {
      return fail(runRecord.id, finalized.status ?? 'failed', finalized.errorCode, finalized.detail ?? finalized.errorCode)
    }
    validated = finalized.validated
    if (signal.aborted) return cancel(runRecord.id)

    ports.activity.beat(runRecord.id, 'persisting')
    const persisted = await persistRunWithDiagnostics(ports.markers, runRecord.id, () =>
      driver.persist({ run: runRecord, frozen, context, validated: validated! }))
    if (!persisted.ok) return fail(runRecord.id, 'failed', ANALYSIS_ERROR_CODES.storageFailed, persisted.detail)

    ports.activity.beat(runRecord.id, 'notifying')
    ports.activity.end(runRecord.id)
    if (retried) ports.repository.retry?.record(runRecord.id, 'succeeded')
    await terminate.announceRunOutcome(runRecord.triggerKey)
    return { status: 'succeeded' }
  }

  return {
    run: (input) => runAnalysisLifecycle(input, {
      getRun: (id) => ports.repository.getRun(id),
      authorFor: (run) => ports.authorFor?.(run),
      runClaimed: (nextInput, run, author, laneHeld) => runClaimed(nextInput, run, author, laneHeld),
      missingRunResult: () => ({ status: 'failed', errorCode: 'analysis-run-not-available' })
    })
  }
}
