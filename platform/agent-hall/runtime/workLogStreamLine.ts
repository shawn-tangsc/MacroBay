/**
 * 一行工作记录 → 一行 zsh 流水（§9.5）：只给人看的概览（谁、干了什么、结果如何），
 * 不印 actorKey / 内部 id / 键名；解析不出标题就退回「角色名 · 结果词」。
 *
 * 2026-12-18 最终配色口径：标题段（角色名 + 动作标题）带该角色的身份色名，结果段中性；
 * 只有失败词标红；采集行整行 routine 灰（见 `sourceCollectionStreamLine`）。
 * 分段拼回后必须与整行 text 逐字相同。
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
  hallLinePartsWithFailure,
  type HallLinePart
} from '@platform/agent-hall/runtime/hallStreamLog'
import { resolveWorkLogFixedRoleCopy } from '@platform/i18n/workLogFixedRoleCopy'
import {
  ANALYSIS_DECLINED_STATUS_KEY,
  analysisFailureSentenceOf,
  analysisRunOutcomeOf
} from '@platform/ai/analysis-run/run/runFailureDisplay'

import { capabilityRegistryAgentRoster } from '../contracts/capabilityRoster'
import { currentHallStreamLanguage, type HallStreamLanguage } from './hallStreamLanguage'

/** 产品文案解析由产品装配注入（平台不 import 产品文案表）。 */
export type HallStreamTextResolver = (
  language: HallStreamLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

let textResolvers: Readonly<{
  productOrSentiment: HallStreamTextResolver
  product: HallStreamTextResolver
}> | undefined

export function configureHallStreamTextResolvers(next: Readonly<{
  productOrSentiment: HallStreamTextResolver
  product: HallStreamTextResolver
}>): void {
  textResolvers = next
}

function resolveProductOrSentimentText(language: HallStreamLanguage, key: string, params?: Readonly<Record<string, string | number>>): string {
  if (textResolvers === undefined) throw new Error('hall-stream-text-resolver-missing')
  return textResolvers.productOrSentiment(language, key, params)
}

function resolveProductText(language: HallStreamLanguage, key: string, params?: Readonly<Record<string, string | number>>): string {
  if (textResolvers === undefined) throw new Error('hall-stream-text-resolver-missing')
  return textResolvers.product(language, key, params)
}

function rosterAgentOf(actorKey: string) {
  return capabilityRegistryAgentRoster.list().find((candidate) => candidate.agentId === actorKey)
}

const HALL = 'pages.intelligence.portal.dashboard.workLog.hall'
const STATUS = 'pages.intelligence.portal.dashboard.workLog.status'

export type HallStreamLineInput = Readonly<{
  actorKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, unknown>>
  /** 旧状态词或生命周期状态词；写侧合法闭集内。 */
  status: string
  /** 规则拒收的原因码（写侧 detailRef 透传）；没有就不带。 */
  failureCode?: string
  failureDetailCode?: string
  /** 新分析运行作者无法解析：只影响显示为「未知角色」，不回落触发方。 */
  authorUnresolved?: true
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

function fixedRoleOf(actorKey: string): (typeof PLATFORM_ROLES)[keyof typeof PLATFORM_ROLES] | undefined {
  return (PLATFORM_ROLES as Readonly<Record<string, (typeof PLATFORM_ROLES)[keyof typeof PLATFORM_ROLES] | undefined>>)[actorKey]
}

function displayNameOf(actorKey: string, language: HallStreamLanguage): string {
  const role = rosterAgentOf(actorKey)
  if (role !== undefined) return language === 'en-US' ? role.title['en-US'] : role.title['zh-CN']
  const fixedName = fixedRoleOf(actorKey)?.homeTitle?.[language]
  if (fixedName !== undefined && fixedName.trim() !== '') return fixedName
  return resolveProductText(language, `${HALL}.stream.unknownActor`)
}

/** 角色身份色的色名（壳层 actorColors 是唯一色值出处）；未知角色没有色名 → 整行中性。 */
function actorColorNameOf(actorKey: string): string | undefined {
  const role = rosterAgentOf(actorKey)
  if (role !== undefined) return role.color
  return fixedRoleOf(actorKey)?.color
}

function lifecycleOf(status: string): string {
  const mapped = LEGACY_WORK_LOG_STATUS_MAP[status] ?? status
  return (workLogLifecycleStatuses as readonly string[]).includes(mapped) ? mapped : 'running'
}

export function hallStreamLineTextOf(input: HallStreamLineInput): Readonly<{
  text: string
  parts?: readonly HallLinePart[]
  roleColor?: string
  actorKey?: string
  wrap?: true
}> {
  const language = currentHallStreamLanguage()
  const actorName = input.authorUnresolved === true
    ? resolveProductText(language, `${HALL}.stream.unknownActor`)
    : displayNameOf(input.actorKey, language)
  const params = stringParamsOf(input.titleParams)
  const productTitle = resolveProductOrSentimentText(language, input.titleKey, params)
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
  const outcome = analysisRunOutcomeOf({
    status: input.status,
    failureCode: input.failureCode ?? null,
    failureDetailCode: input.failureDetailCode ?? null
  })
  const declined = outcome.display === 'declined'
  const lifecycle = declined ? lifecycleOf(outcome.internalStatus) : lifecycleOf(input.status)
  const resultWord = declined
    ? resolveProductText(language, ANALYSIS_DECLINED_STATUS_KEY)
    : resolveProductText(language, `${STATUS}.${lifecycle}`)
  const declinedReason = declined ? analysisFailureSentenceOf(outcome.reasonCode, outcome.reasonDetailCode) : undefined
  let relation: 'handoff' | 'accepted' | null = null
  let suffix = resultWord
  if (typeof input.handoffTo === 'string' && input.handoffTo.trim() !== '') {
    relation = 'handoff'
    suffix = resolveProductText(language, `${HALL}.stream.handoff`, {
      name: displayNameOf(input.handoffTo, language)
    })
  } else if (typeof input.acceptedFrom === 'string' && input.acceptedFrom.trim() !== '') {
    relation = 'accepted'
    suffix = resolveProductText(language, `${HALL}.stream.acceptedFrom`, {
      name: displayNameOf(input.acceptedFrom, language)
    })
  }
  if (relation === null && declined && declinedReason !== undefined && declinedReason !== '') {
    suffix = `${resultWord} · ${declinedReason}`
  }
  const text = resolveProductText(language, `${HALL}.stream.line`, {
    title: titleText,
    result: suffix === '' ? resultWord : suffix
  })

  // 未知角色或解不出标题：不给身份色（渲染层整行中性）。
  const knownActor = input.authorUnresolved !== true
    && (rosterAgentOf(input.actorKey) !== undefined || fixedRoleOf(input.actorKey) !== undefined)
  const roleColor = knownActor && titled !== '' ? actorColorNameOf(input.actorKey) : undefined
  const failedWord = resolveProductText(language, `${STATUS}.failed`)
  const failure = !declined && lifecycle === 'failed' && relation === null
  const parts = partsOf(text, titleText, failure ? failedWord : undefined)
  return Object.freeze({
    text,
    ...(parts === undefined ? {} : { parts }),
    ...(roleColor === undefined ? {} : { roleColor }),
    ...(input.authorUnresolved === true || input.actorKey.trim() === '' ? {} : { actorKey: input.actorKey }),
    ...(declined ? { wrap: true as const } : {})
  })
}

/** 标题段 + 结果/失败词段；拼接后必须与整行 text 逐字相同，拼不出就不分段（渲染层按纯文本）。 */
function partsOf(text: string, titleText: string, failedWord: string | undefined): readonly HallLinePart[] | undefined {
  if (!text.startsWith(titleText)) return undefined
  const titlePart: HallLinePart[] = titleText === '' ? [] : [Object.freeze({ kind: 'title' as const, text: titleText })]
  const rest = text.slice(titleText.length)
  if (rest === '') return Object.freeze(titlePart)
  const restParts = hallLinePartsWithFailure(rest, failedWord, 'last')
  if (restParts === undefined) return undefined
  return Object.freeze([...titlePart, ...restParts])
}

export function appendWorkLogStreamLine(input: HallStreamLineInput): void {
  const line = hallStreamLineTextOf(input)
  if (line.text.trim() === '') return
  appendHallLine({
    text: line.text,
    ...(line.parts === undefined ? {} : { parts: line.parts }),
    ...(line.roleColor === undefined ? {} : { roleColor: line.roleColor }),
    ...(line.actorKey === undefined ? {} : { actorKey: line.actorKey }),
    ...(line.wrap === true ? { wrap: true as const } : {})
  })
}

/** 机械层（`recordWork` / `beginAgentTask`）入参 → 概览行入参：动作即结果，交接带目标。 */
export function hallStreamLineInputOfRuntime(input: Readonly<{
  actorKey: string
  event: WorkLogAction
  titleKey: string
  titleParams?: Readonly<Record<string, unknown>>
  terminal?: 'skipped' | 'refused'
  detailRef?: Readonly<Record<string, unknown>>
  handoff?: Readonly<{ to: string }>
  acceptedFrom?: string
}>): HallStreamLineInput {
  const failureCode = typeof input.detailRef?.failureCode === 'string' ? input.detailRef.failureCode : undefined
  const failureDetailCode = typeof input.detailRef?.failureDetailCode === 'string' ? input.detailRef.failureDetailCode : undefined
  return Object.freeze({
    actorKey: input.actorKey,
    titleKey: input.titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    status: input.terminal ?? WORK_LOG_ACTION_STATUS[input.event],
    ...(failureCode === undefined ? {} : { failureCode }),
    ...(failureDetailCode === undefined ? {} : { failureDetailCode }),
    ...(input.handoff?.to === undefined ? {} : { handoffTo: input.handoff.to }),
    ...(input.acceptedFrom === undefined ? {} : { acceptedFrom: input.acceptedFrom })
  })
}
