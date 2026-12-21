/**
 * 名册读工具（平台侧）：人看的一份（干支 / 管什么 / 神兽年龄 / 化形年龄 / 身高 / 是否启用 / 能取什么数 / 能不能出网）。
 *
 * 两条「不许抄第二份」的硬约束（Chief 2026-12-11）：
 * 1. 身份字段只读角色表（由装配注入），这里一个字也不填；
 * 2. 数据清单只读能力目录的标题，工具名 → 人话标签不手抄。目录里查不到的工具**不静默消失**，
 *    而是把名字带进 caveats 让读者看见；也不写 `unknown`——缺就字段缺席。
 *
 * 只读：不建 bot、不改角色、不触发任何采集。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'

export type AgentRosterRole = Readonly<{
  agentId: string
  zh: string
  en: string
  title: string
  description: string
  enabled?: boolean
  tools: readonly string[]
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  moduleName?: string
  beastAge?: number
  formAge?: number
  heightCm?: number
}>

export type AgentRosterCatalogEntry = Readonly<{
  id: string
  title: Readonly<Partial<Record<AppLanguage, string>>>
}>

export type AgentRosterHandlerDeps = Readonly<{
  getAppLanguage: () => Promise<AppLanguage>
  roles: readonly AgentRosterRole[]
  catalog: readonly AgentRosterCatalogEntry[]
}>

/** DSH 内置工具（不是产品 MCP 能力）：与 `tools` 分开列，出网与否看这一列。 */
const BUILTIN_LABELS = {
  web_fetch: {
    'zh-CN': '出网取页（web_fetch）',
    'en-US': 'Fetch a page (web_fetch)'
  },
  web_search: {
    'zh-CN': '出网搜索（web_search）',
    'en-US': 'Search the web (web_search)'
  }
} as const

export type RosterToolEntry = Readonly<{ tool: string; label: string }>

export type RosterAgentEntry = Readonly<{
  agentId: string
  name: string
  title: string
  role: string
  enabled: boolean
  canGoOnline: boolean
  data: readonly RosterToolEntry[]
  moduleName?: string
  beastAge?: number
  formAge?: number
  heightCm?: number
}>

type RosterInput = { agentId?: unknown }

function catalogLabels(
  language: AppLanguage,
  catalog: readonly AgentRosterCatalogEntry[]
): ReadonlyMap<string, string> {
  return new Map(catalog.map((capability) => [
    capability.id,
    capability.title[language] ?? capability.title['zh-CN'] ?? capability.id
  ]))
}

function entryOf(
  role: AgentRosterRole,
  language: AppLanguage,
  labels: ReadonlyMap<string, string>,
  missing: string[]
): RosterAgentEntry {
  const data: RosterToolEntry[] = []
  for (const tool of role.tools) {
    const label = labels.get(tool)
    // 目录里没有就不编标签：把工具名记进 caveats，让「清单少了谁」是可见的事实。
    if (label === undefined) {
      missing.push(`${role.agentId}:${tool}`)
      continue
    }
    data.push({ tool, label })
  }
  const builtin = role.builtinTools ?? []
  for (const tool of builtin) data.push({ tool, label: BUILTIN_LABELS[tool][language] })
  return {
    agentId: role.agentId,
    name: language === 'zh-CN' ? role.zh : role.en,
    title: role.title,
    role: role.description,
    enabled: role.enabled ?? true,
    canGoOnline: builtin.length > 0,
    data,
    ...(role.moduleName === undefined ? {} : { moduleName: role.moduleName }),
    ...(role.beastAge === undefined ? {} : { beastAge: role.beastAge }),
    ...(role.formAge === undefined ? {} : { formAge: role.formAge }),
    ...(role.heightCm === undefined ? {} : { heightCm: role.heightCm })
  }
}

export async function handleGetAgentRoster(
  input: unknown,
  deps: AgentRosterHandlerDeps
): Promise<unknown> {
  const asked = (input as RosterInput | null)?.agentId
  const wanted = typeof asked === 'string' ? asked.trim() : ''
  const language = await deps.getAppLanguage()
  const labels = catalogLabels(language, deps.catalog)
  const missing: string[] = []
  const roles = wanted.length === 0 ? deps.roles : deps.roles.filter((role) => role.agentId === wanted)
  return {
    state: 'available' as const,
    asOf: new Date().toISOString(),
    agents: roles.map((role) => entryOf(role, language, labels, missing)),
    caveats: [
      ...(wanted.length > 0 && roles.length === 0 ? ['agent-not-found'] : []),
      ...missing.map((tool) => `tool-not-in-catalog:${tool}`)
    ]
  }
}
