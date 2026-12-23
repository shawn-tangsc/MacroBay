/**
 * 定时采集的 zsh 流水（§9.5 + 用户 2026-12-18 口径）：**不进工作记录/任务列表**，
 * 只落一行「现在正在发生什么」的逐行流水；每源每轮一条，由采集 job handler 写一次。
 *
 * 能力层不认识具体源或角色：源 → 主代理人名字与源名由装配方注入（`deps`）。
 * 文案取平台工作记录词表与 data-sources 自己的设置词表，两处都是各归其位的唯一来源。
 */
import {
  appendHallLine,
  currentHallStreamLanguage,
  hallLinePartsWithFailure,
  type HallStreamLanguage
} from '@platform/agent-hall'
import { workLogText } from '@platform/i18n/workLogText'

import { intelligenceSourcesText } from '../i18n/intelligenceSources'

export type SourceCollectionStreamOutcome = Readonly<{
  counts?: Readonly<{ appended: number }>
  reason?: string
  reasonCode?: string
}>

export type SourceCollectionStreamLine = Readonly<{
  finish: (outcome?: SourceCollectionStreamOutcome) => void
  fail: (outcome: SourceCollectionStreamOutcome) => void
  skip: (outcome?: SourceCollectionStreamOutcome) => void
}>

export type SourceCollectionStreamLineDeps = Readonly<{
  /** 源 → 它的主代理人显示名；`undefined` = 这个源没有主代理人（不写流水行）。 */
  actorNameOf: (sourceId: string, language: HallStreamLanguage) => string | undefined
  /** 源 → 它的主代理人 actorKey；首页 zsh 流水按角色身份筛选时只认它。 */
  actorKeyOf?: (sourceId: string) => string | undefined
  /** 源 → 展示名；调用方没给 override 时用它（未知源由装配方兜底成 sourceId）。 */
  sourceNameOf: (sourceId: string, language: HallStreamLanguage) => string
}>

const NOOP: SourceCollectionStreamLine = Object.freeze({
  finish: () => undefined,
  fail: () => undefined,
  skip: () => undefined
})

type StreamKey = keyof typeof workLogText['zh-CN']['hall']['stream']

function fillTemplate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

function streamText(
  language: HallStreamLanguage,
  key: StreamKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = workLogText[language].hall.stream[key]
  return params === undefined ? template : fillTemplate(template, params)
}

function statusFailedText(language: HallStreamLanguage): string {
  return workLogText[language].status.failed
}

function failureCodeText(language: HallStreamLanguage, code: string): string {
  const codes = intelligenceSourcesText[language].syncRun.failureCodes as Readonly<Record<string, string>>
  return codes[code] ?? ''
}

/** 定时采集整行一律例行灰（routine）；失败词按生命周期词单独标红，理由里出现同词不误染。 */
function appendLine(text: string, failureWord?: string, actorKey?: string): void {
  if (text.trim() === '') return
  const parts = hallLinePartsWithFailure(text, failureWord, 'first')
  appendHallLine({
    text,
    routine: true,
    ...(actorKey === undefined || actorKey.trim() === '' ? {} : { actorKey }),
    ...(parts === undefined ? {} : { parts })
  })
}

function reasonTextOf(
  language: HallStreamLanguage,
  outcome: SourceCollectionStreamOutcome,
  aliases: Readonly<Record<string, string>> = {}
): string {
  if (outcome.reason !== undefined && outcome.reason.trim() !== '') return outcome.reason
  if (outcome.reasonCode === undefined) return ''
  if (outcome.reasonCode === 'collect.empty') return streamText(language, 'sourceCollectionEmptyReason')
  const code = aliases[outcome.reasonCode] ?? outcome.reasonCode
  return failureCodeText(language, code)
}

/**
 * 采集一轮开始时调用，返回结算函数；终态只写**一行** zsh 流水（不写工作记录）。
 * 成功：谁 · 定时采集 · 源名 · 完成（有计数时带新增条数）；失败：谁 · 定时采集 · 源名 · 失败 · 原因；
 * 跳过/停用：谁 · 定时采集 · 源名 · 已跳过（有原因时带原因）。
 */
export function beginSourceCollectionStreamLine(
  input: Readonly<{ sourceId: string; sourceName?: string }>,
  deps: SourceCollectionStreamLineDeps
): SourceCollectionStreamLine {
  const language = currentHallStreamLanguage()
  const actor = deps.actorNameOf(input.sourceId, language)
  if (actor === undefined) return NOOP
  const actorKey = deps.actorKeyOf?.(input.sourceId)
  const override = input.sourceName?.trim()
  const source = override !== undefined && override !== ''
    ? override
    : deps.sourceNameOf(input.sourceId, language)
  const base = { actor, source }
  let settled = false
  return Object.freeze({
    finish: (outcome = {}) => {
      if (settled) return
      settled = true
      if (outcome.counts === undefined) {
        appendLine(streamText(language, 'sourceCollectionDone', base), undefined, actorKey)
        return
      }
      appendLine(streamText(language, 'sourceCollectionDoneWithCount', {
        ...base,
        added: outcome.counts.appended
      }), undefined, actorKey)
    },
    fail: (outcome) => {
      if (settled) return
      settled = true
      const reason = reasonTextOf(language, outcome)
      appendLine(
        streamText(language, 'sourceCollectionFailed', {
          ...base,
          reason: reason === '' ? streamText(language, 'sourceCollectionUnknownReason') : reason
        }),
        statusFailedText(language),
        actorKey
      )
    },
    skip: (outcome = {}) => {
      if (settled) return
      settled = true
      const reason = reasonTextOf(language, outcome, { 'reader-disabled': 'provider-disabled' })
      appendLine(streamText(
        language,
        reason === '' ? 'sourceCollectionSkipped' : 'sourceCollectionSkippedWithReason',
        reason === '' ? base : { ...base, reason }
      ), undefined, actorKey)
    }
  })
}
