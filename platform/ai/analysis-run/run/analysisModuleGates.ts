/**
 * 模块闸的通用形状与分派（从产品 `analysis/analysisModuleGates.ts` 迁入平台）。
 *
 * 平台不认识具体模块，也不 import 能力层：各能力在自己的 `analysis/hooks.ts` 交付
 * `decideRun`，由产品装配把「模块 id → 决策函数」的表注入这里。没有闸门的模块显式
 * pass-through，键形对但模块未登记返回 undefined（调用方 fail-closed）。
 */
import type { AnalysisCapabilityHookContribution, AnalysisDecisionContext } from '../contracts/hooks'

export type ModuleGateDecision = Readonly<{ decision: 'queued' }> | Readonly<{ decision: 'skipped'; reasonCode: string }>

export type ModuleGate<TInput = unknown> = (input: TInput) => ModuleGateDecision

export function createPassThroughModuleGate<TInput>(): ModuleGate<TInput> {
  return () => Object.freeze({ decision: 'queued' as const })
}

export function moduleGateForTrigger<TInput>(
  triggerKey: string,
  moduleIdOf: (triggerKey: string) => string | undefined,
  gates: Readonly<Record<string, ModuleGate<TInput>>>
): ModuleGate<TInput> | undefined {
  const moduleId = moduleIdOf(triggerKey)
  return moduleId === undefined ? undefined : gates[moduleId]
}

export type AnalysisModuleGateInput = Readonly<{ triggerKey: string; asOf: string }>

/**
 * 按能力声明的 `decideRun` 槽位组装「模块 id → 模块闸」：
 * - 一个贡献的 `triggerKeys` 声明了哪些 moduleId，就为这些模块提供闸门；
 * - 没有 `decideRun` 的模块显式 pass-through；
 * - 槽位调用只认上下文里的身份与输入原样透传，平台不写任何模块特例。
 */
export function createAnalysisModuleGatesFromContributions<TInput extends AnalysisModuleGateInput>(
  input: Readonly<{
    modules: readonly string[]
    contributions: readonly AnalysisCapabilityHookContribution[]
  }>
): Readonly<Record<string, ModuleGate<TInput>>> {
  type DecisionGate = Readonly<{
    decideRun: NonNullable<AnalysisCapabilityHookContribution['slots']['decideRun']>
    capabilityId: string
    analysisKind: string
    analysisId: string
    moduleId: string
  }>
  const byModule = new Map<string, DecisionGate>()
  for (const contribution of input.contributions) {
    const decideRun = contribution.slots.decideRun
    if (decideRun === undefined) continue
    const moduleIds = new Set(
      (contribution.slots.triggerKeys ?? [])
        .flatMap(declaration => typeof declaration.moduleId === 'string' && declaration.moduleId !== '' ? [declaration.moduleId] : [])
    )
    if (moduleIds.size === 0) moduleIds.add(contribution.analysisId)
    for (const moduleId of moduleIds) {
      byModule.set(moduleId, {
        decideRun,
        capabilityId: contribution.capabilityId,
        analysisKind: contribution.analysisKind,
        analysisId: contribution.analysisId,
        moduleId
      })
    }
  }
  const passThrough = createPassThroughModuleGate<TInput>()
  return Object.freeze(Object.fromEntries(input.modules.map(moduleId => {
    const gate = byModule.get(moduleId)
    if (gate === undefined) return [moduleId, passThrough]
    const gated: ModuleGate<TInput> = (value) => {
      const verdict = gate.decideRun({
        run: { triggerKey: value.triggerKey } as never,
        now: value.asOf,
        timeZone: '',
        match: {
          capabilityId: gate.capabilityId,
          analysisKind: gate.analysisKind,
          analysisId: gate.analysisId,
          moduleId: gate.moduleId
        },
        ...value
      } as unknown as AnalysisDecisionContext)
      if (typeof (verdict as { then?: unknown }).then === 'function') {
        throw new Error('analysis-module-gate-async-unsupported')
      }
      const decision = verdict as Readonly<{ kind: string; reasonCode?: string }>
      return decision.kind === 'skip'
        ? Object.freeze({ decision: 'skipped' as const, reasonCode: String(decision.reasonCode ?? '') })
        : Object.freeze({ decision: 'queued' as const })
    }
    return [moduleId, gated]
  })))
}

type ConfiguredAnalysisModuleGates = Readonly<{
  gates: Readonly<Record<string, ModuleGate<AnalysisModuleGateInput>>>
  moduleIdOf: (triggerKey: string) => string | undefined
}>

let configuredGates: ConfiguredAnalysisModuleGates | undefined

/**
 * 装配处把能力贡献与模块闭集注入一次；平台只保存按模块 id 建好的闸表和触发键 → 模块解析。
 */
export function configureAnalysisModuleGates<TInput extends AnalysisModuleGateInput>(
  input: Readonly<{
    modules: readonly string[]
    contributions: readonly AnalysisCapabilityHookContribution[]
    moduleIdOf: (triggerKey: string) => string | undefined
  }>
): void {
  configuredGates = Object.freeze({
    gates: createAnalysisModuleGatesFromContributions<TInput>({
      modules: input.modules,
      contributions: input.contributions
    }) as Readonly<Record<string, ModuleGate<AnalysisModuleGateInput>>>,
    moduleIdOf: input.moduleIdOf
  })
}

export function configuredAnalysisModuleGates<TInput extends AnalysisModuleGateInput = AnalysisModuleGateInput>(
): Readonly<Record<string, ModuleGate<TInput>>> {
  if (configuredGates === undefined) throw new Error('analysis-run: analysis-module-gates-not-configured')
  return configuredGates.gates as Readonly<Record<string, ModuleGate<TInput>>>
}

/** 按装配时注入的触发键 → 模块解析取该模块的闸门；键形不对/模块未登记都返回 undefined。 */
export function moduleGateFor<TInput extends AnalysisModuleGateInput = AnalysisModuleGateInput>(
  triggerKey: string
): ModuleGate<TInput> | undefined {
  if (configuredGates === undefined) throw new Error('analysis-run: analysis-module-gates-not-configured')
  return moduleGateForTrigger(
    triggerKey,
    configuredGates.moduleIdOf,
    configuredGates.gates
  ) as ModuleGate<TInput> | undefined
}

/** 只给测试清场用。 */
export function resetAnalysisModuleGatesForTests(): void {
  configuredGates = undefined
}
