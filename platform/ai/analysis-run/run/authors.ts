import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { freshPartBeforeRunEnabled } from '@platform/ai/agent/capabilities/runtime'
import type { AnalysisInvocationRuntime, AnalysisInvocationTaskMessageInput } from './invocation'
import { createAnalysisInvocation } from './invocation'

/**
 * 已切到生肖 bot 的模块，作者从这里取（分析按模块拆到预制的生肖 bot）。
 *
 * 平台只保留进程级登记点与按角色登记的机械步骤；角色表、触发键到角色的映射、可用工具与
 * 任务消息拼装都由能力/产品在配置处注入。
 */
export type AnalysisAuthor = Pick<StructuredModelInvocationService, 'invoke'>
export type AnalysisAuthorDescriptor = Readonly<{ zodiacKey: string; agentId: string; skillIds?: readonly string[] }>

type RunLike = Readonly<{ triggerKey?: string; moduleId?: string | null }>
type Registration = Readonly<{ matches: (run: RunLike) => boolean; author: AnalysisAuthor }>

export type AnalysisAuthorBindings = Readonly<{
  roleForZodiacKey: (zodiacKey: string) => AnalysisAuthorDescriptor | undefined
  roleForTrigger: (triggerKey: string | undefined, moduleId?: string | null) => AnalysisAuthorDescriptor | undefined
  allowedToolsFor: (zodiacKey: string) => readonly string[] | undefined
  buildTaskMessages: (input: AnalysisInvocationTaskMessageInput) => readonly StructuredModelMessage[]
}>

const registrations: Registration[] = []
let bindings: AnalysisAuthorBindings | undefined

export function configureAnalysisAuthors(next: AnalysisAuthorBindings | undefined): void {
  bindings = next
}

export function registerAnalysisAuthor(input: Readonly<{ matches: (run: RunLike) => boolean; author: AnalysisAuthor }>): void {
  registrations.push(input)
}

/**
 * 这次运行该由哪位生肖 bot 写；没有登记就 undefined——引擎据此按 `analysis-author-not-registered`
 * 在发起模型调用前失败，不再回退产品侧直连模型供应商。
 */
export function analysisAuthorFor(run: RunLike): AnalysisAuthor | undefined {
  return registrations.find((registration) => registration.matches(run))?.author
}

/** 只给用例：清空登记，避免文件之间互相影响。 */
export function resetAnalysisAuthors(): void {
  registrations.length = 0
}

/**
 * 按角色登记一枚作者：每枚作者各自解析自己的运行时，匹配条件由注入的触发键→角色映射判。
 * 角色表里没有这枚键 → 不登记（认不出就没有作者，不拿别的 bot 顶上）。
 */
export function registerAnalysisAuthorForRole(input: Readonly<{
  zodiacKey: string
  timeoutMs: number
  resolveRuntime: (role: AnalysisAuthorDescriptor) => Promise<AnalysisInvocationRuntime | undefined>
}>): void {
  const active = bindings
  if (active === undefined) return
  const role = active.roleForZodiacKey(input.zodiacKey)
  if (role === undefined) return
  const allowedTools = active.allowedToolsFor(role.zodiacKey)
  registerAnalysisAuthor({
    matches: (run) => active.roleForTrigger(run.triggerKey, run.moduleId)?.zodiacKey === role.zodiacKey,
    author: createAnalysisInvocation({
      resolveRuntime: async () => input.resolveRuntime(role).catch(() => undefined),
      timeoutMs: input.timeoutMs,
      buildTaskMessages: active.buildTaskMessages,
      ...(allowedTools === undefined ? {} : { allowedTools }),
      // 用户 2026-12-24：所有智能体任务每次任务开始前都换干净 part，没有特例；环境变量只作整体回滚。
      ...(freshPartBeforeRunEnabled(globalThis.process.env) ? { freshPartBeforeRun: true } : {})
    })
  })
}
