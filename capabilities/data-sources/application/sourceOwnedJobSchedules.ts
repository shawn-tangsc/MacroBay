/**
 * 源自有作业（不是通用适配器采集）的排期机制。
 *
 * 能力层不认识任何具体作业定义：哪个源拥有哪条定义由装配方注入（`ownership`）。
 * 本模块只做三件事：从定义里挑出 interval 那一条、按定义 id 反查归属源、按开启/关闭
 * 执行 `setSchedule` / `removeSchedule`。
 */
import type { JobRuntime } from '@platform/jobs'

export type SourceOwnedJobDefinition = Readonly<Record<string, unknown>> & Readonly<{ id: string }>

/**
 * 一个源的作业定义归属：
 * - `interval`：必有的间隔作业定义表；找不到 interval 那条属于装配错误，直接抛。
 * - `optional`：其余可选作业定义表；停采时定义表为空，排期里就不该有它。
 */
export type SourceOwnedJobOwnership = Readonly<Record<string, Readonly<{
  interval: readonly Readonly<Record<string, unknown>>[]
  optional?: readonly (readonly Readonly<Record<string, unknown>>[])[]
}>>>

function intervalDefinition(
  definitions: readonly Readonly<Record<string, unknown>>[]
): SourceOwnedJobDefinition {
  const schedule = definitions.find(
    (definition) => (definition.trigger as { kind?: unknown } | undefined)?.kind === 'interval'
  )
  if (!schedule || typeof schedule.id !== 'string') {
    throw new Error('A source-owned job needs one interval definition.')
  }
  return schedule as SourceOwnedJobDefinition
}

/** 可选作业：停采时定义表为空，排期里就不该有它。 */
function optionalIntervalDefinitions(
  definitions: readonly Readonly<Record<string, unknown>>[]
): readonly SourceOwnedJobDefinition[] {
  return definitions.some((definition) => (definition.trigger as { kind?: unknown } | undefined)?.kind === 'interval')
    ? [intervalDefinition(definitions)]
    : []
}

/** 把装配方给的作业定义表整理成「源 → 该源要排期的定义」；不在这里另写一份 id。 */
export function createSourceOwnedJobDefinitions(
  ownership: SourceOwnedJobOwnership
): Readonly<Record<string, readonly SourceOwnedJobDefinition[]>> {
  const result: Record<string, readonly SourceOwnedJobDefinition[]> = {}
  for (const [sourceId, owned] of Object.entries(ownership)) {
    result[sourceId] = Object.freeze([
      intervalDefinition(owned.interval),
      ...(owned.optional ?? []).flatMap(optionalIntervalDefinitions)
    ])
  }
  return Object.freeze(result)
}

/** 反向查：这条排期定义属于哪个源。守卫用例用它把 `listSchedules()` 翻译回源。 */
export function sourceOwnedJobSourceId(
  definitions: Readonly<Record<string, readonly SourceOwnedJobDefinition[]>>,
  definitionId: string
): string | undefined {
  for (const [sourceId, owned] of Object.entries(definitions)) {
    if (owned.some((definition) => definition.id === definitionId)) return sourceId
  }
  return undefined
}

/**
 * 打开 = 按原定义排期；关掉 = 移除定义。
 *
 * 只做 `setSchedule` / `removeSchedule` 两件事：**不**在这里发一次采集（启动立即跑那条仍由
 * 各 runtime 装配时决定），也不判 `readiness`——调用方已经用同一份有效启用判过了。
 */
export function syncSourceOwnedJobSchedules(input: {
  jobRuntime: JobRuntime
  sourceId: string
  enabled: boolean
  definitions: Readonly<Record<string, readonly SourceOwnedJobDefinition[]>>
}): void {
  const owned = input.definitions[input.sourceId]
  if (!owned) return
  for (const definition of owned) {
    if (input.enabled) input.jobRuntime.setSchedule(definition as never)
    else input.jobRuntime.removeSchedule(definition.id)
  }
}
