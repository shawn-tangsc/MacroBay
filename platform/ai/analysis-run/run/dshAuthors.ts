import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { newsFreshPartEnabled } from '@platform/ai/agent/capabilities/runtime'
import type { DshAnalysisRuntime, DshTaskMessageInput } from './dshInvocation'
import { createDshAnalysisInvocation } from './dshInvocation'

/**
 * 已切到生肖 bot 的模块，作者从这里取（分析按模块拆到预制的生肖 bot）。
 *
 * 平台只保留进程级登记点与按角色登记的机械步骤；角色表、触发键到角色的映射、可用工具与
 * 任务消息拼装都由能力/产品在配置处注入。
 */
export type DshAnalysisAuthor = Pick<StructuredModelInvocationService, 'invoke'>
export type DshAuthorRole = Readonly<{ zodiacKey: string; agentId: string; skillIds?: readonly string[] }>

type RunLike = Readonly<{ triggerKey?: string; moduleId?: string | null }>
type Registration = Readonly<{ matches: (run: RunLike) => boolean; author: DshAnalysisAuthor }>

export type DshAuthorBindings = Readonly<{
  roleForZodiacKey: (zodiacKey: string) => DshAuthorRole | undefined
  roleForTrigger: (triggerKey: string | undefined, moduleId?: string | null) => DshAuthorRole | undefined
  allowedToolsFor: (zodiacKey: string) => readonly string[] | undefined
  buildTaskMessages: (input: DshTaskMessageInput) => readonly StructuredModelMessage[]
}>

const registrations: Registration[] = []
let bindings: DshAuthorBindings | undefined

export function configureDshAuthors(next: DshAuthorBindings | undefined): void {
  bindings = next
}

export function registerDshAnalysisAuthor(input: Readonly<{ matches: (run: RunLike) => boolean; author: DshAnalysisAuthor }>): void {
  registrations.push(input)
}

/** 这次运行该由哪位生肖 bot 写；没有登记就 undefined（=仍走产品侧作者）。 */
export function dshAnalysisAuthorFor(run: RunLike): DshAnalysisAuthor | undefined {
  return registrations.find((registration) => registration.matches(run))?.author
}

/** 只给用例：清空登记，避免文件之间互相影响。 */
export function resetDshAnalysisAuthors(): void {
  registrations.length = 0
}

/**
 * 按角色登记一枚作者：每枚作者各自解析自己的运行时，匹配条件由注入的触发键→角色映射判。
 * 角色表里没有这枚键 → 不登记（认不出就没有作者，不拿别的 bot 顶上）。
 */
export function registerDshAnalysisAuthorForRole(input: Readonly<{
  zodiacKey: string
  timeoutMs: number
  resolveRuntime: (role: DshAuthorRole) => Promise<DshAnalysisRuntime | undefined>
}>): void {
  const active = bindings
  if (active === undefined) return
  const role = active.roleForZodiacKey(input.zodiacKey)
  if (role === undefined) return
  const allowedTools = active.allowedToolsFor(role.zodiacKey)
  registerDshAnalysisAuthor({
    matches: (run) => active.roleForTrigger(run.triggerKey, run.moduleId)?.zodiacKey === role.zodiacKey,
    author: createDshAnalysisInvocation({
      resolveRuntime: async () => input.resolveRuntime(role).catch(() => undefined),
      timeoutMs: input.timeoutMs,
      buildTaskMessages: active.buildTaskMessages,
      ...(allowedTools === undefined ? {} : { allowedTools }),
      ...(role.zodiacKey === 'news-sentiment' && newsFreshPartEnabled(globalThis.process.env)
        ? { freshPartBeforeRun: true }
        : {})
    })
  })
}
