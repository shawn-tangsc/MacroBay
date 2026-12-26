/**
 * 酉鸡 · 盘中异动推送文案（产品 §18.5 版式，中英各一套）。
 *
 * 标题用异动触发时刻（读者时区），被复判判断是第 2 版及以上时写版本；
 * 正文 = 触发事实固定句（最多 3 行）+ `复判：逐只 仍成立/不成立/看不清 · 原判断没有改`
 * + `接下来盯：…`（有才写）+ 免责声明。不放四段全文 / 内部字段 / 已不算数措辞。
 */
import type { IntradayAnomaly, IntradayReview, RecordRevision, StandingValue } from '../contracts/verdictRecord'
import { intradayAnomalyLinesOf } from './intradayAnomalySentence'

type Lang = 'zh-CN' | 'en-US'

export type IntradayAlertPushCopy = Readonly<{
  'zh-CN': Readonly<{ title: string; body: string; reason: string }>
  'en-US': Readonly<{ title: string; body: string; reason: string }>
}>

const STANDING_LABEL: Readonly<Record<Lang, Readonly<Record<StandingValue, string>>>> = {
  'zh-CN': { holds: '仍成立', 'not-holds': '不成立', unclear: '看不清' },
  'en-US': { holds: 'still holds', 'not-holds': 'no longer holds', unclear: 'unclear' }
}
const SYMBOL: Readonly<Record<'btc' | 'eth', string>> = Object.freeze({ btc: 'BTC', eth: 'ETH' })

function wallDateTime(iso: string, timeZone: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms))
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
    return `${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
  } catch {
    return iso
  }
}

/** 标题/发生时刻用的触发时间：合并异动里最早的那条（closeAt 优先，其次 observedAt / createdAt）。 */
export function intradayTriggerInstantOf(anomalies: readonly IntradayAnomaly[]): string | undefined {
  const instants = anomalies
    .map((anomaly) => anomaly.closeAt ?? anomaly.observedAt ?? anomaly.createdAt)
    .filter((value) => Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(left) - Date.parse(right))
  return instants[0]
}

export function intradayAlertPushCopyOf(input: Readonly<{
  revision: RecordRevision
  review: IntradayReview
  anomalies: readonly IntradayAnomaly[]
  timeZone: string
}>): IntradayAlertPushCopy {
  const { revision, review, anomalies, timeZone } = input
  const output = review.output
  const triggerAt = intradayTriggerInstantOf(anomalies) ?? review.completedAt ?? review.createdAt
  const time = wallDateTime(triggerAt, timeZone)
  const versionZh = revision.version > 1 ? ` · 第 ${revision.version} 版` : ''
  const versionEn = revision.version > 1 ? ` · Version ${revision.version}` : ''
  const standingLine = (language: Lang): string => {
    const entries = (output?.standing ?? []).map((entry) => `${SYMBOL[entry.instrument]} ${STANDING_LABEL[language][entry.value]}`)
    const tail = language === 'zh-CN' ? '原判断没有改' : 'the call is unchanged'
    const label = language === 'zh-CN' ? '复判：' : 'Recheck: '
    return `${label}${[...entries, tail].join(' · ')}`
  }
  const watchLine = (language: Lang): string | undefined => {
    const text = output?.watchNext.text.trim()
    if (text === undefined || text === '') return undefined
    return language === 'zh-CN' ? `接下来盯：${text}` : `Watch next: ${text}`
  }
  const bodyOf = (language: Lang): string => {
    const lines = [
      ...intradayAnomalyLinesOf(anomalies, language, timeZone),
      standingLine(language),
      ...(watchLine(language) === undefined ? [] : [watchLine(language)!]),
      language === 'zh-CN' ? '仅供参考，不构成投资建议' : 'For reference only; not investment advice.'
    ]
    return lines.join('\n')
  }

  return Object.freeze({
    'zh-CN': Object.freeze({
      title: `🐔 酉鸡 · 盘中异动 · ${time}${versionZh}`,
      body: bodyOf('zh-CN'),
      reason: '你打开了酉鸡盘中异动提醒。'
    }),
    'en-US': Object.freeze({
      title: `🐔 Rooster · Intraday alert · ${time}${versionEn}`,
      body: bodyOf('en-US'),
      reason: 'You turned on Rooster intraday alerts.'
    })
  })
}
