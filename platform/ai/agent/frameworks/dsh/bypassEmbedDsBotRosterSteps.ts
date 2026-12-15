/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * roster 的**两个轻量对齐动作**（执行层到 500 行门禁，抽出来）：
 *  - `applyDeputyRenames`：旧名 → 新名，只改 `name`；
 *  - `applySectionAlignment`：只改 `section`。
 *
 * 两者共用同一条 `post`（由执行层注入）与同一套失败分类；任何一步鉴权/路由失败返回 `false`，
 * 执行层据此整体停手（与其它步骤一致）。
 */

import type { RosterOutcome } from './bypassEmbedDsBotRoster.ts'
import type { DeputyRenameTarget } from './bypassEmbedDsBotDeputyRename.ts'
import type { StaleSectionTarget } from './bypassEmbedDsBotSectionAlign.ts'
import type { SectionRow } from './bypassEmbedEmptySections.ts'

export type Post = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

type Log = ((event: string, fields?: Record<string, unknown>) => void) | undefined

const classify = (outcome: RosterOutcome, response: Response, endpoint: string, failureKind?: string): boolean => {
  if (response.status === 401 || response.status === 403) {
    outcome.failure = { kind: 'auth-rejected', detail: `${endpoint} status ${response.status}` }
    return false
  }
  if (response.status !== 200) {
    outcome.failure = { kind: 'route-unreachable', detail: `${endpoint} status ${response.status}` }
    return false
  }
  return true
}

export async function applyDeputyRenames(input: Readonly<{
  post: Post
  renames: readonly DeputyRenameTarget[]
  outcome: RosterOutcome
  log: Log
}>): Promise<boolean> {
  for (const rename of input.renames) {
    const response = await input.post('update-bot', { id: rename.botId, name: rename.plan.name })
    if (response === null) return false
    if (!classify(input.outcome, response, 'update-bot')) return false
    input.outcome.created.push({ id: `${rename.plan.id}:rename`, botId: rename.botId })
    input.log?.('bypass.roster.renamed', {
      id: rename.plan.id, botId: rename.botId, from: rename.from, to: rename.plan.name
    })
  }
  return true
}

export async function applySectionAlignment(input: Readonly<{
  post: Post
  targets: readonly StaleSectionTarget[]
  outcome: RosterOutcome
  log: Log
}>): Promise<boolean> {
  for (const stale of input.targets) {
    const response = await input.post('update-bot', { id: stale.botId, section: stale.section })
    if (response === null) return false
    if (!classify(input.outcome, response, 'update-bot')) return false
    input.outcome.created.push({ id: `${stale.id}:section`, botId: stale.botId })
    input.log?.('bypass.roster.section-aligned', { id: stale.id, section: stale.section })
    // 用户 2026-12-11：不许有「 · 小弟」专用组。搬走之后空组可能残留——平台没有删组入口，
    // 先记一行证据（不偷偷留着不报）；能删再加。
    if (stale.from !== undefined && stale.from.endsWith(' · 小弟')) {
      input.log?.('bypass.roster.deputy-group-empty', { id: stale.id, emptySection: stale.from, to: stale.section })
    }
  }
  return true
}


/** 空且非内置的分组：逐个删掉（`section-delete`）。 */
export async function applyEmptySectionRemoval(input: Readonly<{
  post: Post
  targets: readonly SectionRow[]
  outcome: RosterOutcome
  log: Log
}>): Promise<boolean> {
  for (const section of input.targets) {
    const response = await input.post('section-delete', { id: section.id })
    if (response === null) return false
    if (!classify(input.outcome, response, 'section-delete')) return false
    input.outcome.created.push({ id: `section:${section.id}`, botId: section.id })
    input.log?.('bypass.roster.empty-section-removed', { name: section.name, id: section.id })
  }
  return true
}


/** 从握手响应里取第一段 `name=value` 会话票据。 */
export function firstCookie(response: Response): string | null {
  const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const raw = list[0] ?? response.headers.get('set-cookie') ?? ''
  const pair = raw.split(';')[0]?.trim() ?? ''
  return pair.includes('=') ? pair : null
}

/**
 * 侧栏颜色对齐（用户 2026-12-11）：老 bot 已经建好，只有新建带颜色不够——
 * 启动时按计划里的 color 逐只 update-bot，只改这一段。
 */
export async function applyColorAlignment(input: Readonly<{
  post: Post
  targets: readonly Readonly<{ id: string; botId: string; color: string }>[]
  outcome: RosterOutcome
  log: Log
}>): Promise<boolean> {
  for (const stale of input.targets) {
    const response = await input.post('update-bot', { id: stale.botId, color: stale.color })
    if (response === null) return false
    if (!classify(input.outcome, response, 'update-bot')) return false
    input.outcome.created.push({ id: `${stale.id}:color`, botId: stale.botId })
    input.log?.('bypass.roster.color-updated', { id: stale.id, color: stale.color })
  }
  return true
}

/** 哪些已有 bot 的颜色与计划不一致（老 bot 改色用；判据只看「当前颜色 ≠ 计划颜色」）。 */
export function colorTargetsOf(input: Readonly<{
  plans: readonly Readonly<{ id: string; name: string; color: string }>[]
  pending: readonly Readonly<{ id: string }>[]
  map: Readonly<Record<string, string | undefined>>
  existing: readonly Readonly<{ id: string; name: string; color?: unknown }>[]
}>): Array<{ id: string; botId: string; color: string }> {
  const targets: Array<{ id: string; botId: string; color: string }> = []
  const pendingIds = new Set(input.pending.map((entry) => entry.id))
  for (const plan of input.plans) {
    if (pendingIds.has(plan.id)) continue
    const botId = input.map[plan.id] ?? input.existing.find((bot) => bot.name === plan.name)?.id
    if (botId === undefined) continue
    const bot = input.existing.find((candidate) => candidate.id === botId)
    if (bot === undefined) continue
    const current = typeof bot.color === 'string' ? bot.color.trim() : ''
    // 读不到颜色（字段缺席）就不动它——「读不到」不等于「没设」，不为它猜一个值写回去。
    if (current === '') continue
    if (current === plan.color) continue
    targets.push({ id: plan.id, botId, color: plan.color })
  }
  return targets
}
