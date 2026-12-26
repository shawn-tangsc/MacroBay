/**
 * §9.18 新闻编辑部动作 → 首页 zsh 流水（一行一个动作，真实执行者归属）。
 *
 * - 只写短标题与短结果；脱敏/截断（≤200 字）仍由 `appendHallLine` 统一做一次；
 * - 文案全部走 `newsroomText` 顶层 `stream.*`（中英两语，零字面量）；缺译不写、不印键名；
 * - 角色名与身份色取名册 `weMediaRoleRows`（不手写名字）；
 * - 分段：标题段（角色 · 动作：）带角色色；失败结果段 `failure` 标红；其余 `result`。
 */
import {
  appendHallLine,
  type HallLinePart
} from '@platform/agent-hall/runtime/hallStreamLog'
import { currentHallStreamLanguage } from '@platform/agent-hall/runtime/hallStreamLanguage'

import { weMediaRoleRows } from '../agents/roles'
import { postAgentIdByTitle } from '../agents/agentDirectory'
import { resolveNewsroomText, type NewsroomTextLanguage } from '../i18n/newsroomText'
import { initialVerdictOf } from '../contracts/postGenerationItems'
import { reviewVerdictOf } from '../workflow/postGenerationReview'

export const SNAKE_STREAM_ACTOR = 'zodiac-snake'

export type WeMediaStreamActionKey =
  | 'gate'
  | 'score'
  | 'recheck'
  | 'start'
  | 'publish'
  | 'timeliness'
  | 'expiry'
  | 'sync'
  | 'sweep'
  | 'revise'
  | 'outcome'
  | 'readyPush'
  | 'send'
  | `step.${string}`

export type WeMediaStreamResultKey =
  | 'gateAccept'
  | 'gateReject'
  | 'gateFailed'
  | 'gateDropped'
  | 'scoreBatch'
  | 'recheck'
  | 'start'
  | 'published'
  | 'unconfirmed'
  | 'publishFailed'
  | 'publishNoChannel'
  | 'stepDone'
  | 'can'
  | 'cannot'
  | 'pass'
  | 'reject'
  | 'unclear'
  | 'timelinessExpire'
  | 'timelinessKeep'
  | 'expiry'
  | 'sync'
  | 'sweep'
  | 'reviseNew'
  | 'revisePublished'
  | 'reviseFailed'
  | 'outcomeSucceeded'
  | 'draftReady'
  | 'readyPushSent'
  | 'readyPushFailed'
  | 'readyPushNoChannel'
  | 'sendPublished'
  | 'outcomeFailed'
  | 'outcomeRefused'

function languageOf(): NewsroomTextLanguage {
  return currentHallStreamLanguage()
}

function textOf(language: NewsroomTextLanguage, key: string, params?: Readonly<Record<string, string | number>>): string {
  return resolveNewsroomText(language, key, params)
}

function roleRowOf(actorKey: string) {
  return weMediaRoleRows.find((row) => row.agentId === actorKey)
}

/** 缺失占位（走文案表，不写死字符）。 */
export function streamDashOf(): string {
  return textOf(languageOf(), 'dash')
}

/** 短标题：去掉换行/多余空白，截到 max 字符（避免把全文塞进流水）；空则用「—」。 */
export function shortTitleOf(value: string | undefined, max = 40): string {
  const cleaned = (value ?? '').replace(/\s+/gu, ' ').trim()
  if (cleaned === '') return textOf(languageOf(), 'dash')
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

/** 短原因：失败原因只留一句短的，不把内部长句写进流水。 */
export function shortReasonOf(value: string | undefined, max = 30): string {
  return shortTitleOf(value, max)
}

export function stepActionKeyOf(stepName: string): WeMediaStreamActionKey | undefined {
  switch (stepName) {
    case '初判': return 'step.initial'
    case '素材单': return 'step.material'
    case '三候选': return 'step.topic'
    case '选观点': return 'step.viewpoint'
    case '开工卡': return 'step.kickoff'
    case '逻辑大纲': return 'step.outline'
    case '正文': return 'step.draft'
    case '标题': return 'step.title'
    case '终审': return 'step.finalReview'
    default: return undefined
  }
}

export function stepActorKeyOf(actorName: string): string | undefined {
  return postAgentIdByTitle(actorName)
}

/** 9 棒结果词：初判/终审用现有解析器取「过/不过/能/不能」；其它步骤「已交」。 */
export function stepResultKeyOf(stepName: string, data: string): WeMediaStreamResultKey {
  if (stepName === '初判') {
    const verdict = initialVerdictOf(data)
    return verdict === 'ok' ? 'can' : verdict === 'refused' ? 'cannot' : 'unclear'
  }
  if (stepName === '终审') {
    const verdict = reviewVerdictOf(data)
    if (verdict.final) return 'pass'
    return /打回/u.test(verdict.reason) ? 'reject' : 'unclear'
  }
  return 'stepDone'
}

export function startSourceKeyOf(trigger: 'score' | 'user' | 'channel'): 'startByScore' | 'startByUser' | 'startByChannel' {
  return trigger === 'user' ? 'startByUser' : trigger === 'channel' ? 'startByChannel' : 'startByScore'
}

export function startSourceTextOf(trigger: 'score' | 'user' | 'channel'): string {
  return textOf(languageOf(), `stream.result.${startSourceKeyOf(trigger)}`)
}

export function appendWeMediaStreamLine(input: Readonly<{
  actorKey: string
  actionKey: WeMediaStreamActionKey
  resultKey: WeMediaStreamResultKey
  resultParams?: Readonly<Record<string, string | number>>
  /** 失败结果词：整段用 failure 标红。 */
  failure?: boolean
  routine?: boolean
}>): void {
  const language = languageOf()
  const row = roleRowOf(input.actorKey)
  const roleName = row?.title ?? textOf(language, 'worklog.actorUnknown')
  const action = input.actionKey.startsWith('step.')
    ? textOf(language, `stream.step.${input.actionKey.slice('step.'.length)}`)
    : textOf(language, `stream.action.${input.actionKey}`)
  const result = textOf(language, `stream.result.${input.resultKey}`, input.resultParams)
  if (action === '' || result === '') {
    console.warn(JSON.stringify({ marker: 'we-media-stream-text-missing', actionKey: input.actionKey, resultKey: input.resultKey }))
    return
  }
  const sep = textOf(language, 'stream.sep')
  const colon = textOf(language, 'stream.colon')
  const title = `${roleName}${sep}${action}`
  const text = textOf(language, 'stream.line', { title, result, colon })
  const titlePart = `${title}${colon}`
  const parts: readonly HallLinePart[] | undefined = text.startsWith(titlePart)
    ? Object.freeze([
        Object.freeze({ kind: 'title' as const, text: titlePart }),
        Object.freeze({ kind: (input.failure === true ? 'failure' : 'result') as HallLinePart['kind'], text: result })
      ])
    : undefined
  appendHallLine({
    text,
    ...(parts === undefined ? {} : { parts }),
    ...(row?.color === undefined ? {} : { roleColor: row.color }),
    actorKey: input.actorKey,
    ...(input.routine === true ? { routine: true as const } : {})
  })
}

/** 独立改稿：新版已出 / 已发出 / 没发出去（失败段标红）。actor 缺省回落巳蛇。 */
export function appendWeMediaReviseLine(input: Readonly<{
  actorKey?: string
  title: string
  resultKey: 'reviseNew' | 'revisePublished' | 'reviseFailed'
  reason?: string
}>): void {
  appendWeMediaStreamLine({
    actorKey: input.actorKey ?? SNAKE_STREAM_ACTOR,
    actionKey: 'revise',
    resultKey: input.resultKey,
    resultParams: input.resultKey === 'reviseFailed'
      ? { title: shortTitleOf(input.title), reason: shortReasonOf(input.reason) }
      : { title: shortTitleOf(input.title) },
    ...(input.resultKey === 'reviseFailed' ? { failure: true } : {})
  })
}

/** §9.40 成稿推手机结果流水：pushReadyPhoneOf 真出结果时写一次（失败/无通道标红）。 */
export function appendReadyPushStreamLineOf(input: Readonly<{
  title: string
  state: 'sent' | 'failed' | 'no-channel'
  reason?: string
}>): void {
  if (input.state === 'sent') {
    appendWeMediaStreamLine({
      actorKey: SNAKE_STREAM_ACTOR,
      actionKey: 'readyPush',
      resultKey: 'readyPushSent',
      resultParams: { title: shortTitleOf(input.title) }
    })
    return
  }
  if (input.state === 'failed') {
    appendWeMediaStreamLine({
      actorKey: SNAKE_STREAM_ACTOR,
      actionKey: 'readyPush',
      resultKey: 'readyPushFailed',
      resultParams: { title: shortTitleOf(input.title), reason: shortReasonOf(input.reason) },
      failure: true
    })
    return
  }
  appendWeMediaStreamLine({
    actorKey: SNAKE_STREAM_ACTOR,
    actionKey: 'readyPush',
    resultKey: 'readyPushNoChannel',
    resultParams: { title: shortTitleOf(input.title) },
    failure: true
  })
}

/** §9.40 发送确认成功流水：首次确认成功才写（不复用发布·已发出）。 */
export function appendSendStreamLineOf(input: Readonly<{ title: string }>): void {
  appendWeMediaStreamLine({
    actorKey: SNAKE_STREAM_ACTOR,
    actionKey: 'send',
    resultKey: 'sendPublished',
    resultParams: { title: shortTitleOf(input.title) }
  })
}

export function appendWeMediaStepLine(input: Readonly<{
  actorName: string
  stepName: string
  data: string
}>): void {
  const actorKey = stepActorKeyOf(input.actorName)
  const actionKey = stepActionKeyOf(input.stepName)
  if (actorKey === undefined || actionKey === undefined) return
  appendWeMediaStreamLine({
    actorKey,
    actionKey,
    resultKey: stepResultKeyOf(input.stepName, input.data)
  })
}
