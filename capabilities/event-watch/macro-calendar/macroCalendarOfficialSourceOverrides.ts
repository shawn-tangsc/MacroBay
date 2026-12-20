import { readJsonFileRecovering, writeJsonFileAtomically } from '@platform/storage/jsonFileStorage'

import { officialSourceStateFor, type OfficialPageState } from '@capabilities/event-watch/browser'
import { officialSourceBackfillDurations, remainingAttempts } from '@capabilities/event-watch/browser'

/**
 * **官网地址的运行时覆盖层**（Chief 契约 §4，用户 2026-12-10）。
 *
 * 为什么要单独一层：码表 JSON 是**构建期文件**（`marketCalendarCodeTable.json`），运行时改它等于
 * 让版本库里的内容和应用里的内容不是同一份，下次构建又被盖掉。所以补录进覆盖层，
 * 键与码表同一身份（指标码），读侧优先级 **码表 > 覆盖层 > pending**。
 *
 * 两条纪律：
 * - **码表优先**：两边都有且地址不同 → 用码表，覆盖层标 `superseded`（码表更新后覆盖层自动失效）。
 * - **只对「待核」入队**：`official-source-todo` 才是缺口；`official-source-not-public`
 *   （会员登录、订阅页）是已核实的事实，不入队、不查。
 */
export const officialSourceOverridePolicy = Object.freeze({
  maximumOverrides: 2_000,
  canonicalUtcPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

export type OfficialSourceOverride = Readonly<{
  metricKey: string
  /** 查到的那一页（机构自己的页面）；`https://` 开头才是可点的外链。 */
  url: string
  domain: string
  pageKind: string
  /** 我方的核对时刻（不是发布日期）。 */
  verifiedAt: string
  fetchedAt: string
  snippet: string
}>

export type OfficialSourceOverrideStore = Readonly<{
  get: (metricKey: string) => OfficialSourceOverride | undefined
  /** 一次调用给出整张表：渲染层按码问，不重新构造。 */
  all: () => ReadonlyMap<string, OfficialSourceOverride>
  /** 装配时读一次盘；之后渲染层只读同步视图。 */
  refresh: () => Promise<boolean>
}>

export function createOfficialSourceOverrideStoreStorage(filePath: string): Readonly<{
  readAll: () => Promise<OfficialSourceOverride[]>
  writeAll: (overrides: OfficialSourceOverride[]) => Promise<void>
}> {
  return {
    async readAll() {
      const parsed = await readJsonFileRecovering(filePath)
      return Array.isArray(parsed) ? parsed as OfficialSourceOverride[] : []
    },
    async writeAll(overrides) {
      await writeJsonFileAtomically(filePath, overrides)
    }
  }
}

function isValidOverride(entry: OfficialSourceOverride): boolean {
  if (typeof entry.metricKey !== 'string' || entry.metricKey === '' || entry.metricKey.startsWith('[')) return false
  if (typeof entry.url !== 'string' || !entry.url.startsWith('https://')) return false
  if (typeof entry.domain !== 'string' || entry.domain === '') return false
  if (typeof entry.pageKind !== 'string' || entry.pageKind === '') return false
  return officialSourceOverridePolicy.canonicalUtcPattern.test(entry.verifiedAt) &&
    officialSourceOverridePolicy.canonicalUtcPattern.test(entry.fetchedAt) &&
    typeof entry.snippet === 'string'
}

export function createOfficialSourceOverrideStore(storage: Readonly<{
  readAll: () => Promise<OfficialSourceOverride[]>
  writeAll: (overrides: OfficialSourceOverride[]) => Promise<void>
}>): OfficialSourceOverrideStore {
  let map: ReadonlyMap<string, OfficialSourceOverride> | undefined
  async function load(): Promise<ReadonlyMap<string, OfficialSourceOverride>> {
    if (map === undefined) {
      const loaded = (await storage.readAll()).filter(isValidOverride)
        .slice(-officialSourceOverridePolicy.maximumOverrides)
      map = new Map(loaded.map((entry) => [entry.metricKey, Object.freeze({ ...entry })]))
    }
    return map
  }
  return {
    all: () => map ?? new Map(),
    get(metricKey) { return map?.get(metricKey) },
    // 首读要异步：调用方在装配处 await 一次 `refresh`，之后渲染层只读同步视图。
    async refresh() { map = undefined; await load(); return true }
  }
}

/**
 * 读侧解析（判据只此一处）：**码表 > 覆盖层 > pending**。
 *
 * `superseded` 不是状态，是一个**信号**：两边都有、地址又不同，说明覆盖层已经过时，
 * 主进程据此记一条 `override-superseded`，界面仍用码表那个地址（不并列两个官网）。
 */
export function resolveOfficialSource(metricKey: string | undefined | null,
  overrideOf: (metricKey: string) => OfficialSourceOverride | undefined = () => undefined):
Readonly<{ state: OfficialPageState; supersededOverride?: OfficialSourceOverride }> {
  const state = officialSourceStateFor(metricKey)
  if (metricKey === undefined || metricKey === null || metricKey === '') return { state }
  const override = overrideOf(metricKey)
  if (override === undefined) return { state }
  // 码表已经有核实过的地址：它优先；地址不同就是「覆盖层过时了」。
  if (state.kind === 'verified') {
    return state.url === override.url ? { state } : { state, supersededOverride: override }
  }
  // 码表是待核或没有这一行：覆盖层补上；`not-public` 仍按码表（那是已核实的事实，不许被顶掉）。
  if (state.kind === 'pending' && state.reason === 'official-source-not-public') return { state }
  return {
    state: { kind: 'verified', agency: override.domain, url: override.url, basis: 'web-backfill' },
    supersededOverride: undefined
  }
}

/**
 * **该不该为这个码去网上找官网**（判据只此一处）：只有「待核」才是缺口。
 *
 * `official-source-todo` 入队；`official-source-not-public` 不查（会员登录、订阅页是已核实的事实）；
 * 已经核实过的更不查。
 */
export function shouldBackfillOfficialSource(metricKey: string): boolean {
  const state = officialSourceStateFor(metricKey)
  return state.kind === 'pending' && state.reason === 'official-source-todo'
}

/**
 * **官网补齐的调度判据**（Chief 2026-12-10 时长表）：出现待核 → 每 6 小时 → 最多 4 次 →
 * 事件后 24 小时停，先到者停。`no-means` 不重试、不占次数（由调用方不推进 attempts）。
 */
export type OfficialSourceBackfillEligibility =
  | Readonly<{ kind: 'enqueue'; dueAt: string }>
  | Readonly<{ kind: 'skip'; reason: 'not-pending' | 'not-due' | 'expired' | 'attempts-exhausted' }>

export function officialSourceBackfillEligibility(input: Readonly<{
  metricKey: string
  nowMs: number
  attempts: number
  /** 事件时刻（用来算「事件后 24 小时」这个死线）；不知道就按「现在」算，宁可多试。 */
  eventAtMs?: number
  enqueuedAtMs?: number
}>): OfficialSourceBackfillEligibility {
  // 只有「待核」才是缺口：已核实、已确认不公开都不查。
  if (!shouldBackfillOfficialSource(input.metricKey)) return { kind: 'skip', reason: 'not-pending' }
  if (remainingAttempts(input.attempts, officialSourceBackfillDurations.maximumAttempts) === 0) {
    return { kind: 'skip', reason: 'attempts-exhausted' }
  }
  const eventAtMs = input.eventAtMs ?? input.enqueuedAtMs ?? input.nowMs
  const deadlineMs = eventAtMs + officialSourceBackfillDurations.deadlineAfterEventMs
  if (input.nowMs >= deadlineMs) return { kind: 'skip', reason: 'expired' }
  const enqueuedAtMs = input.enqueuedAtMs ?? input.nowMs
  // 首次入队即「现在」；之后按 6 小时一段算下一个可试时刻。
  const dueAt = input.attempts === 0
    ? input.nowMs
    : enqueuedAtMs + input.attempts * officialSourceBackfillDurations.intervalMs
  if (dueAt > input.nowMs) return { kind: 'skip', reason: 'not-due' }
  return { kind: 'enqueue', dueAt: new Date(dueAt).toISOString() }
}
