/**
 * 壳层殿的文案工具（B2b）：静态家具文案来自壳 `platformText.agentHall`；状态词按平台生命周期
 * 状态取值，认不出的状态原样退回（**绝不把键名印给读者**）。
 *
 * 数据文案（记录标题、字段标签、产品结论的 labelKey）由 `HallOutlet` 传入的 `resolveText`
 * 解析——壳不碰产品文案表。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { WorkLogStatus } from '@platform/agent-hall/contracts/workLog'
import { resolveWorkLogFixedRoleCopy } from '@platform/i18n/workLogFixedRoleCopy'

import { agentHallText, type AgentHallText } from '../../i18n/agentHallText'

export type HallCopy = AgentHallText

export function hallCopyOf(language: AppLanguage): HallCopy {
  return agentHallText[language] as HallCopy
}

type LeafPaths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : LeafPaths<T[K], `${Prefix}${K}.`>
}[keyof T & string]

export type HallCopyKey = LeafPaths<HallCopy>

/** 渲染 `.` 路径的静态文案键；缺键返回空串（不返回键名）。 */
export function hallTextOf(copy: HallCopy, key: HallCopyKey): string {
  const value = key.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : undefined), copy)
  return typeof value === 'string' ? value : ''
}

/** 参数替换：`{name}` 由调用方给；缺参数就留着占位不接受（原样不炸）。 */
export function fillHallParams(text: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return text
  return Object.entries(params).reduce((acc, [name, value]) => acc.split(`{${name}}`).join(String(value)), text)
}

/**
 * 解析一个键：`agentHall.*` 走壳文案表；其余是产品数据键，走 `resolveText`（返回键名视为解析不出 → 空串）。
 * 给 `StatusPill` 之类的「只收键 + 解析器」组件用——键始终是真的键，不用零参箭头硬塞句子。
 */
export function resolveHallKey(
  copy: HallCopy,
  key: string,
  resolveText: (key: string, params?: Record<string, string | number>) => string
): string {
  if (key.startsWith('agentHall.')) {
    return hallTextOf(copy, key.slice('agentHall.'.length) as HallCopyKey)
  }
  try {
    const text = resolveText(key)
    return text === key ? '' : text
  } catch {
    return ''
  }
}

/** 生命周期状态词；认不出的状态退回状态串本身（不印键名）。 */
export function statusWordOf(copy: HallCopy, status: WorkLogStatus | string): string {
  const table = copy.status as Readonly<Record<string, string>>
  return table[status] ?? status
}

/**
 * 记录数据文案解析：通用层固定角色（`chief` / `channel-bot`）的键走平台文案表，
 * 其余键继续走注入的产品解析口。首页 `agentHall.copy` 由平台同一份表解析，两处口径一致。
 */
export function platformHallResolveText(
  language: AppLanguage,
  resolveText: (key: string, params?: Record<string, string | number>) => string
): (key: string, params?: Record<string, string | number>) => string {
  return (key, params) => resolveWorkLogFixedRoleCopy(language, key, params) ?? resolveText(key, params)
}

/** 状态 → StatusPill 色调闭集（与迁移前同一判据）。 */
export function toneOf(status: WorkLogStatus | string): 'ok' | 'info' | 'muted' | 'warn' | 'bad' {
  if (status === 'succeeded') return 'ok'
  if (status === 'running' || status === 'queued') return 'info'
  if (status === 'failed' || status === 'refused') return 'bad'
  if (status === 'abandoned' || status === 'stopped') return 'warn'
  return 'muted'
}
