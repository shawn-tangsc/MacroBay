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

type RunLike = Readonly<{
  analysisKind?: string
  triggerKey?: string
  moduleId?: string | null
  assignedAuthorAgentId?: string | null
}>
type Registration = Readonly<{ matches: (run: RunLike) => boolean; author: AnalysisAuthor; agentId?: string }>

export type AnalysisAuthorBindings = Readonly<{
  roleForZodiacKey: (zodiacKey: string) => AnalysisAuthorDescriptor | undefined
  /** 按 `agentId` 取角色描述（作者池成员不在主代理人 `agentRoles` 里，需由全角色表给）。 */
  roleForAgentId?: (agentId: string) => AnalysisAuthorDescriptor | undefined
  roleForTrigger: (triggerKey: string | undefined, moduleId?: string | null) => AnalysisAuthorDescriptor | undefined
  allowedToolsFor: (zodiacKey: string) => readonly string[] | undefined
  buildTaskMessages: (input: AnalysisInvocationTaskMessageInput) => readonly StructuredModelMessage[]
  /**
   * 这条 run 是否由作者池分派：绑定值 `null`（新行没选到作者）时按 fail-closed 处理（不回落旧角色映射）；
   * 未配这个钩子时 `null` 与缺席一样走旧映射。其它模块不归池 → 返回 false。
   */
  pooledRun?: (run: RunLike) => boolean
}>

const registrations: Registration[] = []
let bindings: AnalysisAuthorBindings | undefined

export function configureAnalysisAuthors(next: AnalysisAuthorBindings | undefined): void {
  bindings = next
}

export function registerAnalysisAuthor(input: Readonly<{
  matches: (run: RunLike) => boolean
  author: AnalysisAuthor
  agentId?: string
}>): void {
  registrations.push(input)
}

/**
 * 这次运行该由哪位生肖 bot 写；没有登记就 undefined——引擎据此按 `analysis-author-not-registered`
 * 在发起模型调用前失败，不再回退产品侧直连模型供应商。
 */
export function analysisAuthorFor(run: RunLike): AnalysisAuthor | undefined {
  const assigned = run.assignedAuthorAgentId
  // 已绑定的作者：只查这一位（整链/重试固定）；查不到就 undefined，引擎按作者未登记具名失败。
  if (typeof assigned === 'string' && assigned.length > 0) {
    return registrations.find((registration) => registration.agentId === assigned)?.author
  }
  // `null`＝新行在作者池里没选到作者：fail-closed，不回落申猴（旧映射）。
  if (assigned === null && bindings?.pooledRun?.(run) === true) return undefined
  // 字段缺席（旧行/非新闻行）→ 沿用旧的角色映射。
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
    // 角色作者也按 agentId 可查：迁移回填给旧新闻 run 的 `zodiac-monkey` 或后续按作者身份
    // 绑定的其它旧角色，都能直接解析回它登记的那位作者（池外 agentId 仍查不到 → undefined）。
    agentId: role.agentId,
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

/**
 * 按 `agentId` 登记一枚**作者池**作者（新闻分析作者池：白尾/朱尾/青尾/墨尾）。
 *
 * 只认调用方点名登记的 agentId；角色描述取自 `roleForAgentId`（全角色表，含副手），
 * 工具/任务消息按 `analysisRoleKey`（如 `news-sentiment`）取同一份新闻分析工具与消息，不复制。
 * agentId 不在角色表里 → 不登记（返回 false），引擎会按作者未登记具名失败。
 */
export function registerAnalysisAuthorForAgent(input: Readonly<{
  agentId: string
  analysisRoleKey: string
  timeoutMs: number
  resolveRuntime: (role: AnalysisAuthorDescriptor) => Promise<AnalysisInvocationRuntime | undefined>
}>): boolean {
  const active = bindings
  if (active === undefined) return false
  const role = active.roleForAgentId?.(input.agentId)
  if (role === undefined) return false
  const allowedTools = active.allowedToolsFor(input.analysisRoleKey)
  registerAnalysisAuthor({
    agentId: input.agentId,
    // 只按 run 上的绑定匹配，不参与按 trigger 角色匹配（不把别的新闻触发误配到某位小弟）。
    matches: () => false,
    author: createAnalysisInvocation({
      resolveRuntime: async () => input.resolveRuntime(role).catch(() => undefined),
      timeoutMs: input.timeoutMs,
      buildTaskMessages: active.buildTaskMessages,
      ...(allowedTools === undefined ? {} : { allowedTools }),
      ...(freshPartBeforeRunEnabled(globalThis.process.env) ? { freshPartBeforeRun: true } : {})
    })
  })
  return true
}
