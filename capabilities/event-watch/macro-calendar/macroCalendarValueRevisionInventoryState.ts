import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * 值修订表清点的**水位**（Chief 2026-12-10）。
 *
 * 那张表有 177 万行：每次启动都对整表 `count(*)` 要 2 秒多，而它只是「这条表有多大」的一句账。
 * 把上一次的条数与最近一条 `observed_at` 记到旁边一个小文件里，下次启动只数**水位之后的新行**
 * 就够；只有读不到水位（第一次装机、文件坏了）才回到整表 count。
 *
 * 三条纪律：
 * - **水位只用来省算力，不用来做判断**：增量数出来是 rows = 上次条数 + 新行数，读不到就宁可
 *   整表重数一次（慢一秒），也不写一个可能更小的假账。
 * - **原子替换**：先写临时文件再 `rename`，崩在中间不会留下半截 JSON 让下次每次都整表重数。
 * - **坏了就当没有**：解析失败、版本不符、字段不像样，一律返回 `undefined`（= 这次整表数）。
 */
export type CalendarValueRevisionInventoryState = Readonly<{
  rows: number
  latestObservedAt: string | null
}>

export type CalendarValueRevisionInventoryStateStore = Readonly<{
  read: () => CalendarValueRevisionInventoryState | undefined
  write: (state: CalendarValueRevisionInventoryState) => void
}>

const stateVersion = 1
const canonicalInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function createCalendarValueRevisionInventoryStateStore(path: string): CalendarValueRevisionInventoryStateStore {
  return {
    read() {
      try {
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
        if (parsed.version !== stateVersion) return undefined
        const rows = parsed.rows
        const latest = parsed.latestObservedAt
        if (typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 0) return undefined
        if (latest !== null && (typeof latest !== 'string' || !canonicalInstant.test(latest))) return undefined
        return { rows, latestObservedAt: latest as string | null }
      } catch { return undefined }
    },
    write(state) {
      try {
        mkdirSync(dirname(path), { recursive: true })
        const temporary = `${path}.tmp`
        writeFileSync(temporary, JSON.stringify({
          version: stateVersion, rows: state.rows, latestObservedAt: state.latestObservedAt
        }), 'utf8')
        renameSync(temporary, path)
      } catch {
        // 写不进去只损失下一次的省算力：这次数出来的账照样进日志，不回造成错数。
      }
    }
  }
}
