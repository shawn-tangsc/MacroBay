import type { AnalysisRun } from '../contracts/analysisRun'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'
import type {
  AnalysisCapabilityHooks,
  AnalysisHookRegistry,
  AnalysisPromptSpec,
  AnalysisValidationVerdict
} from '../contracts/hooks'
import type { BuildAnalysisPromptInput } from '../prompt/buildPrompt'
import type { AnalysisRunDriver, AnalysisValidationBase } from './engine'
import { createHooksAnalysisRunDriver } from './hooksAnalysisDriver'
import { isSwitchedIdentity, resolveAnalysisHookOf, type SwitchedIdentity } from './switchedAnalysisSnapshot'

export type HookDrivenRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
> = ReturnType<typeof createHooksAnalysisRunDriver<TFrozen, TContext, TValidation>>

/**
 * 按能力身份切换的 hooks 驱动：已切身份走平台 hooks 驱动（`buildMessages`/`validateOutput`），
 * 其余身份保留装配注入的旧驱动；DSH 作者消息分支仍在旧驱动里。
 * 注册表与切换开关由装配传入，平台不 import 能力/产品。
 */
export function createSwitchedHooksRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
>(input: Readonly<{
  registry: AnalysisHookRegistry
  switchedIdentities: readonly SwitchedIdentity[]
  productDriver: HookDrivenRunDriver<TFrozen, TContext, TValidation>
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  snapshotOf: (frozen: TFrozen) => EvidenceSnapshot
  promptInputOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    spec: AnalysisPromptSpec
    significanceSignals?: readonly unknown[]
  }>) => Omit<BuildAnalysisPromptInput, 'spec'>
  validationResultOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    raw: string
    verdict: AnalysisValidationVerdict<unknown>
  }>) => TValidation
}>): HookDrivenRunDriver<TFrozen, TContext, TValidation> {
  const switchedIdentities = input.switchedIdentities
  const pendingSignificance = new Map<string, readonly unknown[]>()
  const hooksDriver = createHooksAnalysisRunDriver<TFrozen, TContext, TValidation>(input.registry, {
    now: input.now,
    timeZone: input.timeZone,
    ...(input.getLanguage === undefined ? {} : { getLanguage: input.getLanguage }),
    resolveModelGate: entry => input.productDriver.resolveModelGate(entry),
    freezeEvidence: entry => input.productDriver.freezeEvidence(entry),
    prepareContext: entry => input.productDriver.prepareContext(entry),
    snapshotOf: input.snapshotOf,
    promptInputOf: ({ run, frozen, context, hooks, spec }) => input.promptInputOf({
      run,
      frozen,
      context,
      hooks,
      spec,
      ...(pendingSignificance.has(run.id) ? { significanceSignals: pendingSignificance.get(run.id)! } : {})
    }),
    validationResultOf: ({ run, frozen, context, hooks, raw, verdict }) => input.validationResultOf({
      run, frozen, context, hooks, raw, verdict
    }),
    isRepairable: (errorCode, context) => input.productDriver.isRepairable(errorCode, context),
    isContentRule: rule => input.productDriver.isContentRule(rule),
    repairMessages: entry => input.productDriver.repairMessages(entry),
    finalizeValidation: entry => input.productDriver.finalizeValidation(entry),
    persist: entry => input.productDriver.persist(entry),
    ...(input.productDriver.tryEarlyDialogue === undefined
      ? {}
      : { tryEarlyDialogue: entry => input.productDriver.tryEarlyDialogue!(entry) })
  })
  const hooksFor = (run: AnalysisRun): AnalysisCapabilityHooks | undefined => {
    const resolved = resolveAnalysisHookOf(input.registry, {
      triggerKey: run.triggerKey,
      moduleId: run.moduleId ?? null,
      triggerEventKey: run.triggerEventKey ?? null,
      analysisKind: run.analysisKind
    })
    return resolved !== undefined && isSwitchedIdentity(resolved.hooks, switchedIdentities)
      ? resolved.hooks
      : undefined
  }
  return {
    ...input.productDriver,
    async buildMessages(entry) {
      if (hooksFor(entry.run) === undefined) return input.productDriver.buildMessages(entry)
      // DSH 作者消息仍由旧驱动产出（它只在有 authorInvocation.buildMessages 时走 DSH 分支）。
      if ((entry.authorInvocation as { buildMessages?: unknown } | undefined)?.buildMessages !== undefined) {
        return input.productDriver.buildMessages(entry)
      }
      if (entry.significanceSignals !== undefined) pendingSignificance.set(entry.run.id, entry.significanceSignals)
      else pendingSignificance.delete(entry.run.id)
      try {
        return await hooksDriver.buildMessages(entry)
      } finally {
        pendingSignificance.delete(entry.run.id)
      }
    },
    validateOutput(entry) {
      return hooksFor(entry.run) === undefined
        ? input.productDriver.validateOutput(entry)
        : hooksDriver.validateOutput(entry)
    }
  }
}
