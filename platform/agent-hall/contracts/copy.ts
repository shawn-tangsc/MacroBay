/**
 * 产品文案解析端口（§11.1.2 ⑦，2026-12-18 裁定）：
 *
 * 首页是壳页，没有 `HallOutlet` 的产品 `resolveText` 上下文；记录标题/结论药丸这类
 * 产品文案按批走这个端口（主进程、产品装配期注册；产品用自己的文案表实现）。
 * 通用层固定角色（`chief` / `channel-bot`）的文案由平台自己解析，不经过产品端口；
 * 其余键走产品端口，解不出 → `null`（首页省略那一行或退该行状态词，**绝不印键名**）。
 *
 * 殿的详情/列表在页面里仍用 `HallOutlet` 的 `resolveText`（背后同一张产品文案表）；
 * 两条路径共用同一份产品实现，不各造一份。
 */
import { resolveWorkLogFixedRoleCopy } from '../../i18n/workLogFixedRoleCopy'

export type AgentHallCopyLanguage = 'zh-CN' | 'en-US'

export type AgentHallCopyParams = Readonly<Record<string, string | number>>

export type AgentHallCopyRequest = Readonly<{
  key: string
  params?: AgentHallCopyParams
}>

export type AgentHallCopyPort = Readonly<{
  resolve: (language: AgentHallCopyLanguage, key: string, params?: AgentHallCopyParams) => string | null
}>

export type AgentHallCopyInput = Readonly<{
  language: AgentHallCopyLanguage
  requests: readonly AgentHallCopyRequest[]
}>

/** 单次批量上限（首页一屏只需几十条文案；超了算非法请求，不猜）。 */
export const AGENT_HALL_COPY_MAX_REQUESTS = 200

let port: AgentHallCopyPort | undefined

export function registerAgentHallCopyPort(next: AgentHallCopyPort): void {
  if (port !== undefined) throw new Error('agent-hall: copy port already registered')
  port = next
}

export function currentAgentHallCopyPort(): AgentHallCopyPort | undefined {
  return port
}

export function resetAgentHallCopyPortForTests(): void {
  port = undefined
}

/** 请求形状校验：语言闭集、requests 为数组且不超上限、每条 key 非空、params 是标量字典。 */
export function parseAgentHallCopyInput(raw: unknown): AgentHallCopyInput | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const language = (raw as { language?: unknown }).language
  if (language !== 'zh-CN' && language !== 'en-US') return undefined
  const requestsRaw = (raw as { requests?: unknown }).requests
  if (!Array.isArray(requestsRaw) || requestsRaw.length > AGENT_HALL_COPY_MAX_REQUESTS) return undefined
  const requests: AgentHallCopyRequest[] = []
  for (const entry of requestsRaw) {
    if (typeof entry !== 'object' || entry === null) return undefined
    const key = (entry as { key?: unknown }).key
    if (typeof key !== 'string' || key.trim() === '') return undefined
    const paramsRaw = (entry as { params?: unknown }).params
    let params: AgentHallCopyParams | undefined
    if (paramsRaw !== undefined) {
      if (typeof paramsRaw !== 'object' || paramsRaw === null || Array.isArray(paramsRaw)) return undefined
      const clean: Record<string, string | number> = {}
      for (const [name, value] of Object.entries(paramsRaw as Record<string, unknown>)) {
        if (typeof value !== 'string' && typeof value !== 'number') return undefined
        clean[name] = value
      }
      params = Object.freeze(clean)
    }
    requests.push(Object.freeze({ key, ...(params === undefined ? {} : { params }) }))
  }
  return Object.freeze({ language, requests: Object.freeze(requests) })
}

/**
 * 批量解析：端口没注册 → 全部 `null`（首页不印键名）；端口抛错 → 由调用方区分「读不到」；
 * 每条结果为空串/等于键 → `null`（解不出就是没有，不回显内部键）。
 */
export function resolveAgentHallCopy(
  language: AgentHallCopyLanguage,
  requests: readonly AgentHallCopyRequest[]
): readonly (string | null)[] {
  if (requests.length === 0) return Object.freeze([])
  const current = port
  return Object.freeze(
    requests.map((request) => {
      const platformValue = resolveWorkLogFixedRoleCopy(language, request.key, request.params)
      if (platformValue !== null) {
        const trimmedPlatform = platformValue.trim()
        return trimmedPlatform === '' || trimmedPlatform === request.key ? null : platformValue
      }
      if (current === undefined) return null
      const value = current.resolve(language, request.key, request.params)
      if (typeof value !== 'string') return null
      const trimmed = value.trim()
      if (trimmed === '' || trimmed === request.key) return null
      return value
    })
  )
}
