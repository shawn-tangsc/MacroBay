/**
 * 首页真实模式的数据构建（§11.1.3）：把 `agentHall.projection / statusSummary / list / stream`
 * 与 `agentHall.copy` 的批量文案结果投影成首页要的 `ResolvedHomeScreen`。
 *
 * 口径：
 *  - 席位 = fixedRoles（coordinator → 中枢 kind lead、external → 对外频道 kind external）
 *    + 名册 `role:'lead'` 按 order；**缺哪席就不画哪席**，不编占位；
 *  - 角色状态与殿同一套推导（`statusSummary` + 声明 `enabled`）；
 *  - 记录与殿同源（调用方用 `list({ reportableOnly: true, homeSentinels: true })` 喂）；
 *    行内真实执行者；用量本轮不接（不画进度条、不编数字，标题行保留「今日用量 —」）；
 *  - 流程只从行的 handoff/acceptedFrom 推导，**两端都在已加载席位里才画边**；
 *  - 产品文案解不出用状态词兜底，**绝不印键名**；浮层/对外虚线无真实来源不画。
 */
import type { AgentHallCopyRequest } from '@platform/agent-hall/contracts/copy'
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'
import type { WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'
import { HOME_ROLE_LIMIT } from '@platform/home/contracts'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { formatShellClock, formatShellDay, formatShellTimeOfDay, resolveSystemTimeZone } from '@platform/ui/time/shellTimeFormat'

import { agentHallText } from '../../i18n/agentHallText'
import { platformText } from '../../i18n/platformText'
import { compareByOccurrence } from '../agent-hall/agentHallFeed'
import { actorColorOf } from '../agent-hall/actorColors'
import { formatTokenCount, tokenTotal } from '../agent-hall/usage'
import { fillTemplate } from './homeText'
import type { ResolvedHomeFlow, ResolvedHomeRole, ResolvedHomeScreen, ResolvedHomeTask, ResolvedRoleStatus } from './homeScreenText'

export type HomeLiveScreenInput = Readonly<{
  language: AppLanguage
  timeZone?: string
  projection: AgentHallProjection
  statuses: readonly WorkLogActorStatus[]
  items: readonly WorkLogListItem[]
  /** 读口单独返回的被隐藏固定角色行：不进任务列表，但今日用量与交棒连线照算。 */
  hiddenFixedRoleItems?: readonly WorkLogListItem[]
  lines: readonly HallLine[]
  /** 读口报告的「被隐藏的固定角色行数」：只用于区分有记录但按规则不列 vs 确实没有。 */
  hiddenFixedRoleCount?: number
  /** 与 `homeCopyRequestsOf(items)` 等长、同序的文案结果；解不出是 null。 */
  copyTexts: readonly (string | null)[]
}>

type CopyPair = Readonly<{ title: string | null; badge: string | null }>

function copyParamsOf(titleParams: Readonly<Record<string, unknown>>): Record<string, string | number> | undefined {
  const out: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(titleParams)) {
    if (typeof value === 'string' || typeof value === 'number') out[name] = value
    else if (typeof value === 'boolean') out[name] = String(value)
  }
  return Object.keys(out).length === 0 ? undefined : Object.freeze(out)
}

/** 首页要批量取的产品文案：每条记录先取 titleKey（带参数），有 statusChip 再取它的 labelKey。 */
export function homeCopyRequestsOf(items: readonly WorkLogListItem[]): readonly AgentHallCopyRequest[] {
  const requests: AgentHallCopyRequest[] = []
  for (const item of items) {
    const params = copyParamsOf(item.titleParams as Readonly<Record<string, unknown>>)
    requests.push(Object.freeze({ key: item.titleKey, ...(params === undefined ? {} : { params }) }))
    if (item.statusChip !== undefined) requests.push(Object.freeze({ key: item.statusChip.labelKey }))
  }
  return Object.freeze(requests)
}

function copyLookupOf(
  items: readonly WorkLogListItem[],
  copyTexts: readonly (string | null)[]
): ReadonlyMap<WorkLogListItem, CopyPair> {
  const map = new Map<WorkLogListItem, CopyPair>()
  let cursor = 0
  const take = (): string | null => {
    const value = copyTexts[cursor]
    cursor += 1
    return typeof value === 'string' && value.trim() !== '' ? value : null
  }
  for (const item of items) {
    const title = take()
    const badge = item.statusChip === undefined ? null : take()
    map.set(item, Object.freeze({ title, badge }))
  }
  return map
}

function handoffTargetOf(item: WorkLogListItem): string | undefined {
  const payload = item.payload as Readonly<Record<string, unknown>> | undefined
  const fromPayload = typeof payload?.to === 'string' && payload.to.trim() !== '' ? payload.to : undefined
  if (fromPayload !== undefined) return fromPayload
  return typeof item.handoffTo === 'string' && item.handoffTo.trim() !== '' ? item.handoffTo : undefined
}

function acceptedFromOf(item: WorkLogListItem): string | undefined {
  const payload = item.payload as Readonly<Record<string, unknown>> | undefined
  const fromPayload = typeof payload?.acceptedFrom === 'string' && payload.acceptedFrom.trim() !== '' ? payload.acceptedFrom : undefined
  if (fromPayload !== undefined) return fromPayload
  return typeof item.acceptedFrom === 'string' && item.acceptedFrom.trim() !== '' ? item.acceptedFrom : undefined
}

export function buildHomeLiveScreen(input: HomeLiveScreenInput): ResolvedHomeScreen {
  const language = input.language
  const homeCopy = platformText[language].home
  const hallCopy = agentHallText[language]
  const timeZone = input.timeZone ?? resolveSystemTimeZone()
  const now = new Date()
  const nowIso = now.toISOString()
  const terminalTimeOf = (at: string): string => {
    const sameDay = formatShellDay(at, timeZone) !== null && formatShellDay(at, timeZone) === formatShellDay(nowIso, timeZone)
    return sameDay
      ? (formatShellTimeOfDay(at, { timeZone, precision: 'second' }) ?? at)
      : (formatShellClock(at, { timeZone, now }) ?? at)
  }
  const declarations = new Map(input.projection.declarations.map((entry) => [entry.actorKey, entry]))
  const statuses = new Map(input.statuses.map((entry) => [entry.actorKey, entry]))

  const liveStatusOf = (actorKey: string): ResolvedRoleStatus => {
    const declaration = declarations.get(actorKey)
    if (declaration !== undefined && declaration.enabled === false) return 'offline'
    const status = statuses.get(actorKey)
    if (status === undefined) return 'idle'
    if (status.running > 0) return 'active'
    if (status.todayCount > 0) return 'done'
    return 'idle'
  }

  const fixedRoles = [...(input.projection.fixedRoles ?? [])].sort((left, right) =>
    left.seat === right.seat ? 0 : left.seat === 'coordinator' ? -1 : 1
  )
  const allRoles: ResolvedHomeRole[] = []
  for (const fixed of fixedRoles) {
    const name = fixed.title[language] ?? fixed.title['zh-CN'] ?? fixed.agentId
    const kind = fixed.seat === 'coordinator' ? 'lead' : 'external'
    const roleTitle = fixed.seat === 'coordinator' ? homeCopy.fixed.coordinator : homeCopy.fixed.external
    const avatarUrl = agentAvatarUrlOf(fixed.agentId)
    allRoles.push({
      id: fixed.agentId,
      kind,
      name,
      roleTitle,
      status: liveStatusOf(fixed.agentId),
      accent: actorColorOf(fixed.color),
      ...(fixed.color === undefined ? {} : { roleColor: fixed.color }),
      ...(avatarUrl === undefined ? {} : { avatarUrl })
    })
  }
  const leads = input.projection.roster
    .filter((entry) => entry.role === 'lead')
    .slice()
    .sort((left, right) => left.order - right.order)
  leads.forEach((entry, index) => {
    const name = entry.title[language] ?? entry.title['zh-CN'] ?? entry.agentId
    const roleTitle = entry.roleTitle?.[language] ?? entry.roleTitle?.['zh-CN'] ?? ''
    const avatarUrl = agentAvatarUrlOf(entry.agentId)
    allRoles.push({
      id: entry.agentId,
      kind: 'member',
      ordinal: String(index + 1).padStart(2, '0'),
      capabilityId: entry.capabilityId,
      name,
      roleTitle,
      status: liveStatusOf(entry.agentId),
      accent: actorColorOf(entry.color),
      ...(entry.color === undefined ? {} : { roleColor: entry.color }),
      ...(avatarUrl === undefined ? {} : { avatarUrl })
    })
  })
  // 首页是设计槽位表（14 = 2 固定 + 12 lead）：超出的角色不进首页，但**不许静默丢**——显式截断并记诊断。
  const roles = allRoles.length > HOME_ROLE_LIMIT ? allRoles.slice(0, HOME_ROLE_LIMIT) : allRoles
  if (allRoles.length > roles.length) {
    console.warn('[home] roles truncated to seat limit', {
      total: allRoles.length,
      kept: roles.length,
      dropped: allRoles.slice(roles.length).map((role) => role.id)
    })
  }
  const roleIds = new Set(roles.map((role) => role.id))

  const rosterByActor = new Map(input.projection.roster.map((entry) => [entry.agentId, entry]))
  const directoryByActor = new Map((input.projection.directory ?? []).map((entry) => [entry.agentId, entry]))
  const fixedByActor = new Map(fixedRoles.map((entry) => [entry.agentId, entry]))
  const actorNameOf = (actorKey: string): string => {
    const directory = directoryByActor.get(actorKey)
    if (directory !== undefined) {
      const name = directory.title[language] ?? directory.title['zh-CN'] ?? ''
      const roleTitle = directory.roleTitle?.[language] ?? directory.roleTitle?.['zh-CN'] ?? ''
      if (name === '') return hallCopy.actorUnknown
      return roleTitle === '' ? name : `${name} · ${roleTitle}`
    }
    const entry = rosterByActor.get(actorKey)
    if (entry !== undefined) {
      const name = entry.title[language] ?? entry.title['zh-CN'] ?? ''
      const roleTitle = entry.roleTitle?.[language] ?? entry.roleTitle?.['zh-CN'] ?? ''
      if (name === '') return hallCopy.actorUnknown
      return roleTitle === '' ? name : `${name} · ${roleTitle}`
    }
    const fixed = fixedByActor.get(actorKey)
    if (fixed !== undefined) return fixed.title[language] ?? fixed.title['zh-CN'] ?? hallCopy.actorUnknown
    return hallCopy.actorUnknown
  }

  const hiddenFixedItems = input.hiddenFixedRoleItems ?? []
  const dataItemsByWorkKey = new Map<string, WorkLogListItem>()
  for (const item of input.items) dataItemsByWorkKey.set(item.workKey, item)
  for (const item of hiddenFixedItems) dataItemsByWorkKey.set(item.workKey, item)
  const dataItems = [...dataItemsByWorkKey.values()]
  const copyLookup = copyLookupOf([...input.items, ...hiddenFixedItems], input.copyTexts)
  const sorted = input.items.slice().sort(compareByOccurrence)
  const tasks: ResolvedHomeTask[] = sorted.map((item) => {
    const statusWord = (hallCopy.status as Readonly<Record<string, string>>)[item.status] ?? item.status
    const copy = copyLookup.get(item)
    const job = copy?.title ?? statusWord
    const badge = copy?.badge ?? statusWord
    const rawObject = (item.titleParams as Readonly<Record<string, unknown>> | undefined)?.object
    const title = typeof rawObject === 'string' ? rawObject.trim() : ''
    const note = (item.summary ?? '').trim()
    const tokenInput = item.tokens?.input
    const tokenOutput = item.tokens?.output
    const tokenTotalValue = tokenTotal(item.tokens)
    const tokenLabel =
      typeof tokenInput === 'number' && typeof tokenOutput === 'number' && Number.isFinite(tokenInput + tokenOutput)
        ? fillTemplate(hallCopy.usageTokens, { value: formatTokenCount(tokenInput + tokenOutput) })
        : undefined
    const tone = item.status === 'failed' || item.status === 'refused' ? 'fail' : tokenLabel !== undefined ? 'token' : 'default'
    return Object.freeze({
      id: item.workKey,
      day: formatShellDay(item.occurredAt, timeZone) ?? '',
      time: formatShellTimeOfDay(item.occurredAt, { timeZone }) ?? '',
      actorName: actorNameOf(item.actorKey),
      actorId: item.actorKey,
      job,
      badge,
      tone,
      ...(tokenLabel === undefined ? {} : { tokenLabel }),
      ...(tokenTotalValue === undefined ? {} : { tokenTotal: tokenTotalValue }),
      ...(title === '' ? {} : { title }),
      ...(note === '' ? {} : { note })
    })
  })

  const flows: ResolvedHomeFlow[] = []
  const seenEdges = new Set<string>()
  const pushEdge = (from: string, to: string, item: WorkLogListItem): void => {
    if (from === '' || to === '' || from === to) return
    if (!roleIds.has(from) || !roleIds.has(to)) return
    const key = `${from}|${to}|${item.workKey}`
    if (seenEdges.has(key)) return
    seenEdges.add(key)
    const text = copyLookup.get(item)?.title ?? ''
    flows.push(Object.freeze({ kind: 'handoff' as const, from, to, label: text, title: text }))
  }
  const flowSource = dataItems.slice().sort(compareByOccurrence)
  for (const item of flowSource) {
    const to = handoffTargetOf(item)
    if (to !== undefined) pushEdge(item.actorKey, to, item)
    const acceptedFrom = acceptedFromOf(item)
    if (acceptedFrom !== undefined) pushEdge(acceptedFrom, item.actorKey, item)
  }

  const externalFixed = fixedRoles.find((entry) => entry.seat === 'external')
  const duty =
    input.projection.duty === null
      ? Object.freeze({ label: homeCopy.duty.unreadable, facts: Object.freeze([]) })
      : Object.freeze({
          label: homeCopy.duty.label,
          ...(externalFixed === undefined ? {} : { actorId: externalFixed.agentId }),
          facts: Object.freeze([
            fillTemplate(homeCopy.duty.today, { count: input.projection.duty.today }),
            fillTemplate(homeCopy.duty.last, {
              time:
                input.projection.duty.lastAt === null
                  ? homeCopy.placeholder
                  : formatShellTimeOfDay(input.projection.duty.lastAt, { timeZone }) ?? homeCopy.placeholder
            }),
            fillTemplate(homeCopy.duty.failed, { failed: input.projection.duty.failed })
          ])
        })
  const day = formatShellDay(new Date().toISOString(), timeZone) ?? ''
  const workingCount = roles.filter((role) => role.status === 'active' || role.status === 'busy').length
  let todayTokens = 0
  let hasTodayTokens = false
  for (const item of dataItems) {
    if (formatShellDay(item.occurredAt, timeZone) !== day) continue
    const total = tokenTotal(item.tokens)
    if (total === undefined) continue
    todayTokens += total
    hasTodayTokens = true
  }
  const usage = Object.freeze({
    title: hasTodayTokens
      ? `${homeCopy.usage.title} ${fillTemplate(hallCopy.usageTokens, { value: formatTokenCount(todayTokens) })}`
      : homeCopy.usage.title,
    meta: fillTemplate(workingCount === 0 ? homeCopy.usage.metaIdle : homeCopy.usage.metaBusy, { count: workingCount, day })
  })

  return Object.freeze({
    title: platformText[language].nav.home,
    terminalTitle: homeCopy.terminal.title,
    terminalIntro: Object.freeze(input.lines.map((line) => Object.freeze({
      text: line.text,
      time: terminalTimeOf(line.at),
      ...(line.roleColor === undefined ? {} : { roleColor: line.roleColor }),
      ...(line.routine === true ? { routine: true as const } : {}),
      ...(line.parts === undefined ? {} : { parts: line.parts })
    }))),
    duty,
    usage,
    roles: Object.freeze(roles),
    tasks: Object.freeze(tasks),
    ...(tasks.length === 0 && (input.hiddenFixedRoleCount ?? 0) > 0 ? { tasksHiddenFixedRoles: true as const } : {}),
    flows: Object.freeze(flows)
  })
}
