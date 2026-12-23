/**
 * 午马采集任务的首页 zsh 例行流水：与数据源采集同一形态（routine 灰行、失败词标红、不写工作记录）。
 * 每次运行终态由 job handler 调用一次；只写进程内存（appendHallLine），不落库、不建表。
 */
import {
  appendHallLine,
  currentHallStreamLanguage,
  hallLinePartsWithFailure,
  type HallStreamLanguage
} from '@platform/agent-hall'
import { workLogText } from '@platform/i18n/workLogText'

import { localizedRetrospectText, resolveRetrospectText, type RetrospectLanguage } from '../i18n/tables'
import type { ExchangeSlotView } from '../contracts/connectionState'

export type CollectionLineAction = 'snapshot' | 'tradeSync' | 'tradeReconcile' | 'retentionPrune'
export type CollectionLineOutcome = 'done' | 'failed' | 'skipped'

type LocalizedText = Readonly<{ 'zh-CN': string; 'en-US': string }>

const TASK_KEYS: Readonly<Record<CollectionLineAction, string>> = {
  snapshot: 'retrospect.stream.task.snapshot',
  tradeSync: 'retrospect.stream.task.tradeSync',
  tradeReconcile: 'retrospect.stream.task.tradeReconcile',
  retentionPrune: 'retrospect.stream.task.retentionPrune'
}

function reasonTextOf(language: RetrospectLanguage, reasonCode: string): string {
  const portfolioKey = `retrospect.portfolio.reason.${reasonCode}`
  const portfolio = resolveRetrospectText(language, portfolioKey)
  if (portfolio !== portfolioKey) return portfolio
  const streamKey = `retrospect.stream.reason.${reasonCode}`
  const stream = resolveRetrospectText(language, streamKey)
  if (stream !== streamKey) return stream
  return resolveRetrospectText(language, 'retrospect.stream.reason.other', { code: reasonCode })
}

/** 连接展示名（能力文案表）；拿不到时按规格写「无交易所」行，不写连接 id/凭据/路径。 */
export async function collectionTargetOf(
  service: Readonly<{ getState: () => Promise<Readonly<{ slots: readonly ExchangeSlotView[] }>> }>,
  connectionId: string
): Promise<LocalizedText | undefined> {
  try {
    const state = await service.getState()
    return state.slots.find((slot) => slot.connectionId === connectionId)?.displayName
  } catch {
    return undefined
  }
}

export function appendCollectionLine(input: Readonly<{
  action: CollectionLineAction
  target?: LocalizedText
  outcome: CollectionLineOutcome
  reasonCode?: string
  pruned?: number
}>): void {
  const language = currentHallStreamLanguage() as HallStreamLanguage
  const title = resolveRetrospectText(language, 'retrospect.portfolio.title')
  const task = resolveRetrospectText(language, TASK_KEYS[input.action])
  const status = workLogText[language].status
  const result = input.outcome === 'done' ? status.succeeded
    : input.outcome === 'failed' ? status.failed : status.skipped
  const reason = reasonTextOf(language, input.reasonCode ?? 'other')
  let text: string
  if (input.action === 'retentionPrune' && input.outcome === 'done') {
    text = resolveRetrospectText(language, 'retrospect.stream.linePruneDone', {
      title, task, result, count: input.pruned ?? 0
    })
  } else if (input.target === undefined) {
    text = resolveRetrospectText(language, 'retrospect.stream.lineWithReasonNoExchange', {
      title, task, result, reason
    })
  } else if (input.outcome === 'done') {
    text = resolveRetrospectText(language, 'retrospect.stream.lineDone', {
      title, task, exchange: localizedRetrospectText(language, input.target), result
    })
  } else {
    text = resolveRetrospectText(language, 'retrospect.stream.lineWithReason', {
      title, task, exchange: localizedRetrospectText(language, input.target), result, reason
    })
  }
  if (text.trim() === '') return
  const parts = input.outcome === 'failed'
    ? hallLinePartsWithFailure(text, status.failed, 'first')
    : undefined
  appendHallLine({
    text,
    routine: true,
    actorKey: 'zodiac-horse',
    ...(parts === undefined ? {} : { parts })
  })
}
