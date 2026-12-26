import { useEffect, useState, type ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellTimeOfDay } from '@platform/ui/time/shellTimeFormat'

import {
  POLICY_PATH_OUTCOME_ORDER,
  changeInPp,
  formatSignedPp,
  namedOutcomes,
  policyPathText,
  type PolicyPathOutcome
} from '@capabilities/macro-research/browser'
import {
  policyPathDay,
  policyPathLastAction,
  percentOf,
  type PolicyPathReadResult
} from '@capabilities/macro-research/ui'

/**
 * 辰龙工作台「利率路径」卡（设计稿：辰龙值班室-v2 / 交付图）。
 *
 * 工作台自己出一张读数卡：标题 + 归属 + 采样信息；主读数（概率 / 档位 / 较上一日）、
 * 分段条与图例（各档概率与较上一日）；四条事实（下次会议 / 政策区间 / SEP 中位 / 上次投票）；
 * 最后一行口径说明。它与总览里的 `PolicyPathCard` 同源同读数，只是排版按工作台设计稿。
 *
 * 结算期（决议刚出、市场已切到下一场）仍沿用 `PolicyPathCard`，因为那里的结算条与「已定价/偏鹰」
 * 语义不在本卡设计里；调用方负责分派。
 */
type PolicyPathReading = Extract<PolicyPathReadResult, Readonly<{ state: 'available' }>>['reading']

const BAR_COLORS = ['var(--gold)', 'var(--vio)', 'var(--bear)', 'var(--cyan)', 'var(--orange)'] as const

/** 倒计时按设计稿的单位档：超过一天只写天；不足一天写时分；不足一小时写分秒。 */
function countdownText(meetingAt: string, nowMs: number, text: typeof policyPathText['zh-CN'] | typeof policyPathText['en-US']): string | undefined {
  const left = Date.parse(meetingAt) - nowMs
  if (!Number.isFinite(left) || left <= 0) return undefined
  const total = Math.floor(left / 1_000)
  const days = Math.floor(total / 86_400)
  if (days > 0) return text.deskCountdownDays.replace('{days}', String(days))
  const hours = Math.floor((total % 86_400) / 3_600)
  if (hours > 0) {
    return text.deskCountdownHours
      .replace('{hours}', String(hours))
      .replace('{minutes}', String(Math.floor((total % 3_600) / 60)))
  }
  return text.deskCountdownMinutes
    .replace('{minutes}', String(Math.floor(total / 60)))
    .replace('{seconds}', String(total % 60))
}

function outcomeLabel(outcome: PolicyPathOutcome, text: typeof policyPathText['zh-CN'] | typeof policyPathText['en-US']): string {
  return outcome === 'no-change' ? text.unchanged : text.outcomes[outcome]
}

export function DragonWorkbenchRatePathLive({ reading, readAt, locale }: Readonly<{
  reading: PolicyPathReading
  /** 这次读数是什么时候读的（`PolicyPathReadResult.asOf`），显示「截至」。 */
  readAt: string
  locale: 'zh-CN' | 'en-US'
}>): ReactElement {
  const text = policyPathText[locale]
  const timeZone = useShellTimeZone()
  const probability = reading.probability
  const distribution = probability?.distribution
  const change = probability?.changeInPp24h
  const named = distribution === undefined
    ? undefined
    : namedOutcomes(distribution)
      .sort((left, right) => distribution[right] - distribution[left])
  const rest = distribution === undefined || named === undefined
    ? 0
    : POLICY_PATH_OUTCOME_ORDER
      .filter((outcome) => !named.includes(outcome))
      .reduce((sum, outcome) => sum + distribution[outcome], 0)
  const restOutcomes = named === undefined
    ? []
    : POLICY_PATH_OUTCOME_ORDER.filter((outcome) => !named.includes(outcome))
  const day = probability?.comparison?.day
  const dayRest = day === undefined ? 0 : restOutcomes.reduce((sum, outcome) => sum + day[outcome], 0)
  const lastAction = reading.lastDecision?.vote === undefined
    ? undefined
    : policyPathLastAction(reading, reading.settlement, text)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const meetingAt = reading.meetingAt
  useEffect(() => {
    if (meetingAt === undefined || Date.parse(meetingAt) <= Date.now()) return
    const timer = setInterval(() => setNowMs(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [meetingAt])
  const countdown = meetingAt === undefined ? undefined : countdownText(meetingAt, nowMs, text)
  const meetingDay = policyPathDay(reading.meetingDate, locale)
  const range = reading.targetRange === undefined
    ? '—'
    : `${reading.targetRange.lowerPercent.toFixed(2)} – ${reading.targetRange.upperPercent.toFixed(2)}%`
  const sepMedian = reading.sep?.medianCurrentYear === undefined
    ? '—'
    : `${reading.sep.medianCurrentYear.toFixed(1)}% · ${policyPathDay(reading.sep.asOf, locale)}`
  const vote = reading.lastDecision?.vote === undefined
    ? '—'
    : `${lastAction ?? '—'} · ${reading.lastDecision.vote.for}–${reading.lastDecision.vote.against}`

  // 设计稿卡头只写墙钟时刻（截至/采样）；与快照类读数卡同一写法，日期由页面上下文承担。
  const readAtText = formatShellTimeOfDay(readAt, { timeZone }) ?? readAt
  const sampleText = probability === undefined ? undefined : (formatShellTimeOfDay(probability.asOf, { timeZone }) ?? probability.asOf)
  const meta = sampleText === undefined
    ? text.deskMetaNoSample.replace('{asOf}', readAtText)
    : text.deskMeta.replace('{asOf}', readAtText).replace('{sample}', sampleText)
  const percent = probability === undefined ? undefined : percentOf(probability.value)
  const percentNumber = percent !== undefined && percent.endsWith('%') ? percent.slice(0, -1) : percent
  // 与总览卡同一语义：加息概率上行偏鹰（红），下行偏鸽（绿）；工作台设计稿里 .up 是绿、.down 是红。
  const changeClass = change === undefined || change === 0 ? '' : change > 0 ? ' down' : ' up'

  return (
    <section className="pc-card" aria-label={text.title}>
      <div className="pc-h">
        <b>{text.title}</b>
        <span className="owner">{text.deskOwner}</span>
        <span className="pc-sub">{meta}</span>
      </div>
      <div className="pc-rate-head">
        <span className="pc-big">{percentNumber === undefined ? '—' : <>{percentNumber}<i>%</i></>}</span>
        {probability === undefined ? null : <span className="pc-v">{outcomeLabel(probability.outcome, text)}</span>}
        {change === undefined ? null : <span className={`pc-chg${changeClass}`}>{formatSignedPp(change)}pp</span>}
        {change === undefined ? null : <span className="pc-muted">{text.deskCompare}</span>}
      </div>
      {distribution === undefined || named === undefined ? null : (
        <>
          <div className="pc-bar" aria-hidden="true">
            {named.map((outcome, index) => (
              <i key={outcome} style={{ width: `${Math.round(distribution[outcome] * 1000) / 10}%`, background: BAR_COLORS[Math.min(index, BAR_COLORS.length - 1)] ?? BAR_COLORS[0] }} />
            ))}
            {rest > 0
              ? <i style={{ width: `${Math.round(rest * 1000) / 10}%`, background: named.length >= 3 ? 'var(--dw-c75)' : 'var(--bear)' }} />
              : null}
          </div>
          <div className="pc-legend">
            {named.map((outcome) => (
              <span key={outcome}>
                {outcomeLabel(outcome, text)} <b>{percentOf(distribution[outcome])}</b>{' '}
                {day === undefined ? null : <em>{formatSignedPp(changeInPp(distribution[outcome], day[outcome]))}pp</em>}
              </span>
            ))}
            {rest > 0 ? (
              <span>
                {text.deskRestLabel} <b>{percentOf(rest)}</b>{' '}
                {day === undefined || restOutcomes.length === 0 ? null : <em>{formatSignedPp(changeInPp(rest, dayRest))}pp</em>}
                {restOutcomes.length === 0 ? null : (
                  <span>{text.deskRestList.replace('{list}', restOutcomes.map((outcome) => text.outcomes[outcome]).join(locale === 'zh-CN' ? '、' : ', '))}</span>
                )}
              </span>
            ) : null}
          </div>
        </>
      )}
      <div className="pc-kv"><span>{text.meeting}</span><span>{countdown === undefined ? meetingDay : `${meetingDay} · ${countdown}`}</span></div>
      <div className="pc-kv"><span>{text.range}</span><span>{range}</span></div>
      <div className="pc-kv"><span>{text.sepMedian}</span><span>{sepMedian}</span></div>
      <div className="pc-kv"><span>{text.deskLastVote}</span><span>{vote}</span></div>
      <div className="pc-note">{helpTrigger({ text: text.deskNote })}</div>
    </section>
  )
}
