/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：近 7 天用量扫描的**短时缓存**（只为了不让每次启动都重新解 2500+ 个会话日志；
 * 7 天真机扫描约 8.5 秒）。缓存只是同一台机器上扫描结果的副本，不是新数据源：过期就重扫，
 * 扫描失败才退回它；没有缓存再退回 `dshToolScopeUsageSnapshot.ts` 的冻结快照。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import type { ToolScopeUsage } from './dshToolScopePolicy.ts'

export const TOOL_SCOPE_USAGE_CACHE_FILE_NAME = 'macrobay-tool-scope-usage.json'
export const TOOL_SCOPE_USAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000

export type ToolScopeUsageCache = Readonly<{ scannedAt: number; usage: ToolScopeUsage }>

export function readToolScopeUsageCache(path: string): ToolScopeUsageCache | undefined {
  let parsed: unknown
  try {
    if (!existsSync(path)) return undefined
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const record = parsed as { scannedAt?: unknown; usage?: unknown }
  if (typeof record.scannedAt !== 'number' || !Number.isFinite(record.scannedAt)) return undefined
  if (record.usage === null || typeof record.usage !== 'object' || Array.isArray(record.usage)) return undefined
  const usage: Record<string, readonly string[]> = {}
  for (const [roleId, names] of Object.entries(record.usage as Record<string, unknown>)) {
    if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) return undefined
    usage[roleId] = Object.freeze([...names])
  }
  return Object.freeze({ scannedAt: record.scannedAt, usage: Object.freeze(usage) })
}

export function writeToolScopeUsageCache(path: string, scannedAt: number, usage: ToolScopeUsage): boolean {
  try {
    writeFileSync(path, JSON.stringify({ version: 1, scannedAt, usage }), 'utf8')
    return true
  } catch {
    return false
  }
}
