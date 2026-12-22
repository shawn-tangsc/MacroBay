import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'
import type {
  AnalysisCapabilityHooks,
  AnalysisHookRegistry,
  AnalysisPromptSpec,
  AnalysisValidationVerdict
} from '../contracts/hooks'
import type { AnalysisRun } from '../contracts/analysisRun'
import { buildAnalysisMessages, type BuildAnalysisPromptInput } from '../prompt/buildPrompt'
import type {
  AnalysisRunDriver,
  AnalysisValidationBase
} from './engine'

type DriverPort<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase,
  K extends keyof AnalysisRunDriver<TFrozen, TContext, TValidation>
> = AnalysisRunDriver<TFrozen, TContext, TValidation>[K]

/**
 * hooks 驱动的运行器端口：平台只负责按 hooks 取提示词/校验与渲染骨架；
 * 快照加载、上下文准备、修复、发布与落库仍由装配注入（不 import 能力或产品）。
 */
export type HooksAnalysisRunDriverPorts<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
> = Readonly<{
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  signal?: AbortSignal
  resolveModelGate: DriverPort<TFrozen, TContext, TValidation, 'resolveModelGate'>
  freezeEvidence: DriverPort<TFrozen, TContext, TValidation, 'freezeEvidence'>
  prepareContext: DriverPort<TFrozen, TContext, TValidation, 'prepareContext'>
  snapshotOf: (frozen: TFrozen) => EvidenceSnapshot
  promptInputOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    spec: AnalysisPromptSpec
  }>) => Omit<BuildAnalysisPromptInput, 'spec'>
  validationResultOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    raw: string
    verdict: AnalysisValidationVerdict<unknown>
  }>) => TValidation
  isRepairable: DriverPort<TFrozen, TContext, TValidation, 'isRepairable'>
  isContentRule: DriverPort<TFrozen, TContext, TValidation, 'isContentRule'>
  repairMessages: DriverPort<TFrozen, TContext, TValidation, 'repairMessages'>
  finalizeValidation: DriverPort<TFrozen, TContext, TValidation, 'finalizeValidation'>
  persist: DriverPort<TFrozen, TContext, TValidation, 'persist'>
  tryEarlyDialogue?: DriverPort<TFrozen, TContext, TValidation, 'tryEarlyDialogue'>
  /**
   * 平台 session 对话驱动（§4.1.20.6 ②）：能力钩子的 `earlyDialogue` 与产品注入的
   * `tryEarlyDialogue` 都没接管时，交给它处理本档的多轮对话；不认领返回 undefined。
   */
  sessionDialogue?: Readonly<{
    tryEarlyDialogue?: DriverPort<TFrozen, TContext, TValidation, 'tryEarlyDialogue'>
  }>
}>

const INVALID_JSON = 'analysis-invalid-json'

function runContextOf(ports: Readonly<{
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  signal?: AbortSignal
}>, run: AnalysisRun) {
  return {
    run,
    now: ports.now(),
    timeZone: ports.timeZone(),
    ...(ports.getLanguage === undefined ? {} : { getLanguage: ports.getLanguage }),
    ...(ports.signal === undefined ? {} : { signal: ports.signal })
  }
}

/** 由 `AnalysisHookRegistry` 驱动的通用运行器；能力未注册或四方法不齐即 fail-closed。 */
export function createHooksAnalysisRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
>(
  registry: AnalysisHookRegistry,
  ports: HooksAnalysisRunDriverPorts<TFrozen, TContext, TValidation>
): AnalysisRunDriver<TFrozen, TContext, TValidation> {
  const hooksOf = (run: AnalysisRun): AnalysisCapabilityHooks => {
    const match = registry.resolve({
      triggerKey: run.triggerKey,
      moduleId: run.moduleId ?? null,
      triggerEventKey: run.triggerEventKey ?? null,
      analysisKind: run.analysisKind
    })
    if (match === undefined) {
      throw new Error(`analysis-hooks-not-found:${run.analysisKind}:${run.triggerKey}`)
    }
    return match.hooks
  }
  const earlyDialogue = ports.tryEarlyDialogue ?? ports.sessionDialogue?.tryEarlyDialogue
  const hookHasEarlyDialogue = registry.definitions().some(hooks => hooks.earlyDialogue !== undefined)
  const earlyFromHooks = async (input: Parameters<NonNullable<NonNullable<HooksAnalysisRunDriverPorts<TFrozen, TContext, TValidation>['tryEarlyDialogue']>>>[0]) => {
    const match = registry.resolve({
      triggerKey: input.run.triggerKey,
      moduleId: input.run.moduleId ?? null,
      triggerEventKey: input.run.triggerEventKey ?? null,
      analysisKind: input.run.analysisKind
    })
    const hook = match?.hooks.earlyDialogue
    if (hook === undefined) return undefined
    return hook({
      run: input.run,
      frozen: input.frozen,
      laneHeld: input.laneHeld,
      ...(input.model === null ? {} : { model: { providerId: input.model.providerId, modelId: input.model.modelId } }),
      ...(input.signal === undefined ? {} : { signal: input.signal })
    })
  }
  const driver: AnalysisRunDriver<TFrozen, TContext, TValidation> = {
    resolveModelGate: input => ports.resolveModelGate(input),
    freezeEvidence: input => ports.freezeEvidence(input),
    prepareContext: input => ports.prepareContext(input),
    async buildMessages(input) {
      const hooks = hooksOf(input.run)
      const spec = await hooks.buildPrompt(runContextOf(ports, input.run))
      const promptInput = ports.promptInputOf({
        run: input.run,
        frozen: input.frozen,
        context: input.context,
        hooks,
        spec
      })
      return buildAnalysisMessages({ spec, ...promptInput })
    },
    ...(earlyDialogue === undefined && !hookHasEarlyDialogue
      ? {}
      : {
        async tryEarlyDialogue(input) {
          const fromHook = await earlyFromHooks(input)
          if (fromHook !== undefined) return fromHook as never
          return earlyDialogue === undefined ? undefined : earlyDialogue(input)
        }
      }),
    async validateOutput(input) {
      const hooks = hooksOf(input.run)
      let parsed: unknown
      let verdict: AnalysisValidationVerdict<unknown>
      try {
        parsed = JSON.parse(input.raw)
        verdict = await hooks.validateOutput({
          ...runContextOf(ports, input.run),
          snapshot: ports.snapshotOf(input.frozen),
          output: parsed,
          settleContent: input.settleContent === true
        })
      } catch (error) {
        verdict = error instanceof SyntaxError
          ? { ok: false, errorCode: INVALID_JSON, detailCode: INVALID_JSON }
          : { ok: false, errorCode: 'analysis-invalid-output-schema', detailCode: error instanceof Error ? error.message : String(error) }
      }
      return ports.validationResultOf({
        run: input.run,
        frozen: input.frozen,
        context: input.context,
        hooks,
        raw: input.raw,
        verdict
      })
    },
    isRepairable: (errorCode, context) => ports.isRepairable(errorCode, context),
    isContentRule: rule => ports.isContentRule(rule),
    repairMessages: input => ports.repairMessages(input),
    finalizeValidation: input => ports.finalizeValidation(input),
    persist: input => ports.persist(input)
  }
  return driver
}
