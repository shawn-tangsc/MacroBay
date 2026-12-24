/**
 * 戌狗日常读数 / 读取失败的 zsh 例行流水（2026-12-25 用户口径）：
 * 这类规则任务不进任务列表、不写工作记录，只追加一行 routine 流水；文字走现有
 * 工作记录词表（角色名、`title.dog.ruleTrigger`、`hall.stream.line`、`status`）
 * 与本包 i18n 的 `signalStream` 对象串，解析不出就不写，不硬拼。
 */
import {
  appendHallLine,
  currentHallStreamLanguage,
  hallLinePartsWithFailure,
  type HallStreamLanguage
} from '@platform/agent-hall'
import { workLogText } from '@platform/i18n/workLogText'

import { DERIVATIVES_DOG_AGENT_ID, derivativesAgentRoles } from '../agents/roles'
import { resolveDerivativesText } from '../i18n/tables'

function fillTemplate(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => params[key] ?? match)
}

function actorNameOf(language: HallStreamLanguage): string | undefined {
  const role = derivativesAgentRoles.find((candidate) => candidate.agentId === DERIVATIVES_DOG_AGENT_ID)
  const name = role === undefined ? undefined : language === 'en-US' ? role.en : role.zh
  return typeof name === 'string' && name.trim() !== '' ? name : undefined
}

function titleOf(language: HallStreamLanguage, object: string): string | undefined {
  const actor = actorNameOf(language)
  if (actor === undefined || object.trim() === '') return undefined
  const lineTemplate: string = workLogText[language].hall.stream.line
  const titleTemplate: string = workLogText[language].title.dog.ruleTrigger
  if (lineTemplate === '' || titleTemplate === '') return undefined
  const productTitle = fillTemplate(titleTemplate, { object })
  return fillTemplate(lineTemplate, { title: actor, result: productTitle })
}

function appendRoutine(text: string, failureWord?: string): void {
  if (text.trim() === '') return
  const parts = failureWord === undefined ? undefined : hallLinePartsWithFailure(text, failureWord, 'first')
  appendHallLine({
    text,
    routine: true,
    actorKey: DERIVATIVES_DOG_AGENT_ID,
    ...(parts === undefined ? {} : { parts })
  })
}

/** 日常读数一行（简版 / 结算点完整版）；不写工作记录、不产生任务卡。 */
export function appendPositioningDailyStreamLine(input: Readonly<{ asset: 'BTC' | 'ETH'; settlement: boolean }>): void {
  const language = currentHallStreamLanguage()
  const object = resolveDerivativesText(
    language,
    input.settlement ? 'signalStream.dailyReadingSettlement' : 'signalStream.dailyReading',
    { asset: input.asset }
  )
  const title = titleOf(language, object)
  if (title === undefined) return
  const lineTemplate: string = workLogText[language].hall.stream.line
  if (lineTemplate === '') return
  const text = fillTemplate(lineTemplate, { title, result: workLogText[language].status.succeeded })
  appendRoutine(text)
}

/** 规则触发命中一行（对象如「BTC 永续 · 新多进场」）；不写工作记录、不产生任务卡。 */
export function appendPositioningTriggerStreamLine(input: Readonly<{
  asset: 'BTC' | 'ETH'
  triggerLabel: (language: HallStreamLanguage) => string
}>): void {
  const language = currentHallStreamLanguage()
  const trigger = input.triggerLabel(language)
  if (trigger.trim() === '') return
  const object = resolveDerivativesText(language, 'signalStream.triggerObject', { asset: input.asset, trigger })
  const title = titleOf(language, object)
  if (title === undefined) return
  const lineTemplate: string = workLogText[language].hall.stream.line
  if (lineTemplate === '') return
  const text = fillTemplate(lineTemplate, { title, result: workLogText[language].status.succeeded })
  appendRoutine(text)
}

/** 日常读数读取失败一行（带失败原因）；不写工作记录、不产生任务卡、不推送。 */
export function appendPositioningReadFailedStreamLine(input: Readonly<{ reason: string }>): void {
  const language = currentHallStreamLanguage()
  const object = resolveDerivativesText(language, 'signalStream.dailyReadFailed')
  const title = titleOf(language, object)
  if (title === undefined) return
  const reason = input.reason.trim() === ''
    ? resolveDerivativesText(language, 'signalStream.unknownReason')
    : input.reason
  const template = resolveDerivativesText(language, 'signalStream.lineWithReason')
  if (reason === '' || template === '') return
  const failedWord = workLogText[language].status.failed
  const text = fillTemplate(template, { title, result: failedWord, reason })
  appendRoutine(text, failedWord)
}
