/**
 * 模块闸的通用形状与分派（从产品 `analysis/analysisModuleGates.ts` 迁入平台）。
 *
 * 平台不认识具体模块，也不 import 能力层：各能力在自己的 `analysis/hooks.ts` 交付
 * `decideRun`，由产品装配把「模块 id → 决策函数」的表注入这里。没有闸门的模块显式
 * pass-through，键形对但模块未登记返回 undefined（调用方 fail-closed）。
 */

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
