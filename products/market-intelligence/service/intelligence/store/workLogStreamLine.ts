/**
 * 一行工作记录 → 一行 zsh 流水（§9.5）：只给人看的概览（谁、干了什么、结果如何），
 * 不印 actorKey / 内部 id / 键名；解析不出标题就退回「角色名 · 结果词」。
 *
 * 同时挂在产品的两条写入路径上（`appendWorkLog` 与机械层 `configureWorkRecordRuntime.append`），
 * 每条记录恰好写一行；更细的步骤由能力直接调 `appendHallLine`，这里不重复。
 * 脱敏与截断由 `appendHallLine` 统一做一次。
 */
import { PLATFORM_ROLES } from '@platform/ai/agent/roles/platformRoles'
import {
  LEGACY_WORK_LOG_STATUS_MAP,
  WORK_LOG_ACTION_STATUS,
  workLogLifecycleStatuses,
  type WorkLogAction
} from '@platform/agent-hall/contracts/workLog'
import {
  appendHallLine,
  hallLineSegmentsWithDanger,
  type HallLineCategory,
  type HallLineSegment
} from '@platform/agent-hall/runtime/hallStreamLog'
import { resolveWorkLogFixedRoleCopy } from '@platform/i18n/workLogFixedRoleCopy'

import { allAgentRoles } from '../../../contracts/agentRoles'
import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { currentHallStreamLanguage, type HallStreamLanguage } from '../workLogStreamLanguage'

const HALL = 'pages.intelligence.portal.dashboard.workLog.hall'
const STATUS = 'pages.intelligence.portal.dashboard.workLog.status'

export type HallStreamLineInput = Readonly<{
  workKey: string
  actorKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, unknown>>
  /** 旧状态词或生命周期状态词；写侧合法闭集内。 */
  status: string
  handoffTo?: string
  acceptedFrom?: string
}>

function stringParamsOf(params: Readonly<Record<string, unknown>> | undefined): Record<string, string | number> | undefined {
  if (params === undefined) return undefined
  const out: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' || typeof value === 'number') out[key] = value
    else if (typeof value === 'boolean') out[key] = String(value)
  }
  return Object.keys(out).length === 0 ? undefined : out
}

function displayNameOf(actorKey: string, language: HallStreamLanguage): string {
  const role = allAgentRoles.find((candidate) => candidate.agentId === actorKey)
  if (role !== undefined) return language === 'en-US' ? role.en : role.zh
  const fixed = (PLATFORM_ROLES as Readonly<Record<string, (typeof PLATFORM_ROLES)[keyof typeof PLATFORM_ROLES] | undefined>>)[actorKey]
  const fixedName = fixed?.homeTitle?.[language]
  if (fixedName !== undefined && fixedName.trim() !== '') return fixedName
  return resolveProductTextKey(language, `${HALL}.stream.unknownActor`)
}

function lifecycleOf(status: string): string {
  const mapped = LEGACY_WORK_LOG_STATUS_MAP[status] ?? status
  return (workLogLifecycleStatuses as readonly string[]).includes(mapped) ? mapped : 'running'
}

const WORK_LOG_TITLE_PREFIX = 'pages.intelligence.portal.dashboard.workLog.title.'
const CONTENT_TITLE_SUFFIXES = ['.snake.aiAction', '.rabbit.aiAction'] as const
const CHANNEL_TITLE_SUFFIX = '.ox.calendarBroadcast'

/**
 * 行类别（界面设计 2026-12-18 口径，按顺序判第一条命中）：
 * 1. 协调/群任务：有 handoff/acceptedFrom 或 workKey 以 `group:` 开头（采集行由写入方固定标 collect）；
 * 2. 固定角色：chief → 协调（调配中枢），channel-bot → 频道（对外频道）；
 * 3. 标题键后缀：`.snake.aiAction`/`.rabbit.aiAction` → 内容；`.ox.calendarBroadcast` → 频道；
 *    其余已知 `workLog.title.*` → 分析；
 * 4. 其他。
 */
export function hallStreamCategoryOf(
  input: Readonly<{
    actorKey: string
    titleKey: string
    workKey: string
    handoffTo?: string
    acceptedFrom?: string
  }>
): HallLineCategory {
  const hasRelation =
    (typeof input.handoffTo === 'string' && input.handoffTo.trim() !== '')
    || (typeof input.acceptedFrom === 'string' && input.acceptedFrom.trim() !== '')
  if (hasRelation || input.workKey.startsWith('group:')) return 'coordination'
  if (input.actorKey === 'chief') return 'coordination'
  if (input.actorKey === 'channel-bot') return 'channel'
  if (CONTENT_TITLE_SUFFIXES.some((suffix) => input.titleKey.endsWith(suffix))) return 'content'
  if (input.titleKey.endsWith(CHANNEL_TITLE_SUFFIX)) return 'channel'
  if (input.titleKey.startsWith(WORK_LOG_TITLE_PREFIX)) return 'analysis'
  return 'other'
}

export function hallStreamLineTextOf(input: HallStreamLineInput): Readonly<{
  category: HallLineCategory
  text: string
  segments?: readonly HallLineSegment[]
}> {
  const language = currentHallStreamLanguage()
  const actorName = displayNameOf(input.actorKey, language)
  const params = stringParamsOf(input.titleParams)
  const productTitle = resolveProductTextKey(language, input.titleKey, params)
  const title = productTitle === ''
    ? resolveWorkLogFixedRoleCopy(language, input.titleKey, params) ?? ''
    : productTitle
  const titled = title !== '' && title !== input.titleKey && !/\{\w+\}/u.test(title) ? title : ''
  const titleText =
    titled === ''
      ? actorName
      : actorName !== '' && titled !== actorName && !titled.startsWith(`${actorName} · `)
        ? `${actorName} · ${titled}`
        : titled
  const lifecycle = lifecycleOf(input.status)
  const resultWord = resolveProductTextKey(language, `${STATUS}.${lifecycle}`)
  let relation: 'handoff' | 'accepted' | null = null
  let suffix = resultWord
  if (typeof input.handoffTo === 'string' && input.handoffTo.trim() !== '') {
    relation = 'handoff'
    suffix = resolveProductTextKey(language, `${HALL}.stream.handoff`, {
      name: displayNameOf(input.handoffTo, language)
    })
  } else if (typeof input.acceptedFrom === 'string' && input.acceptedFrom.trim() !== '') {
    relation = 'accepted'
    suffix = resolveProductTextKey(language, `${HALL}.stream.acceptedFrom`, {
      name: displayNameOf(input.acceptedFrom, language)
    })
  }
  const text = resolveProductTextKey(language, `${HALL}.stream.line`, {
    title: titleText,
    result: suffix === '' ? resultWord : suffix
  })
  const failedWord = resolveProductTextKey(language, `${STATUS}.failed`)
  const segments = lifecycle === 'failed' && relation === null
    ? hallLineSegmentsWithDanger(text, failedWord, { occurrence: 'last' })
    : undefined
  return Object.freeze({
    category: hallStreamCategoryOf(input),
    text,
    ...(segments === undefined ? {} : { segments })
  })
}

export function appendWorkLogStreamLine(input: HallStreamLineInput): void {
  const line = hallStreamLineTextOf(input)
  if (line.text.trim() === '') return
  appendHallLine({
    category: line.category,
    text: line.text,
    ...(line.segments === undefined ? {} : { segments: line.segments })
  })
}

/** 机械层（`recordWork` / `beginAgentTask`）入参 → 概览行入参：动作即结果，交接带目标。 */
export function hallStreamLineInputOfRuntime(input: Readonly<{
  workKey: string
  actorKey: string
  event: WorkLogAction
  titleKey: string
  titleParams?: Readonly<Record<string, unknown>>
  terminal?: 'skipped' | 'refused'
  handoff?: Readonly<{ to: string }>
  acceptedFrom?: string
}>): HallStreamLineInput {
  return Object.freeze({
    workKey: input.workKey,
    actorKey: input.actorKey,
    titleKey: input.titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    status: input.terminal ?? WORK_LOG_ACTION_STATUS[input.event],
    ...(input.handoff?.to === undefined ? {} : { handoffTo: input.handoff.to }),
    ...(input.acceptedFrom === undefined ? {} : { acceptedFrom: input.acceptedFrom })
  })
}
