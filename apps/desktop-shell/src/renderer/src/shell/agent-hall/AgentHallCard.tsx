/**
 * 壳层殿的一张卡（B2b，迁自产品 ZodiacHallCard）：
 *
 *  - 行内写**真实执行者**：角色标题/头像/颜色按真实 `actorKey` 取名册（小弟不冒名主代理人）；
 *  - 结论读平台读口贴上的通用 `statusChip` / `statusConflict`（`labelKey` 由产品 `resolveText` 解析）；
 *    没有 chip 或解析不出 → 退回该行自己的状态词，**绝不把键名印给读者**；
 *  - 监看三态（running 行才看 `monitor`）；失败/拒绝行第二行带原因（原因完整、对象按预算压缩）。
 */
import type { ReactElement } from 'react'

import type { WorkLogDetail, WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '@platform/agent-hall/read/workLogFacts'
import { StatusPill } from '@platform/ui/components/status-pill'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'

import { actorColorNameOf, actorTitleOf, type HallDeclarations, type HallRoster } from './roster'
import { actorRingStyleOf } from './actorColors'
import { broadcastSummaryLineOf, cardHeadAndSubjectOf, failedReasonLineOf, hallSecondLineOf } from './cardLines'
import { monitorPillStateOf, monitorReasonOf } from './monitor'
import { fillHallParams, resolveHallKey, statusWordOf, toneOf, type HallCopy } from './text'

import { HallUsageLine } from './usage'

export type AgentHallCardProps = Readonly<{
  item: WorkLogListItem
  detail: WorkLogDetail | null
  copy: HallCopy
  roster: HallRoster
  declarations: HallDeclarations
  language: AppLanguage
  /** 产品文案解析口：数据键（记录标题、动作词、字段标签、结论 labelKey）用它。 */
  resolveText: (key: string, params?: Record<string, string | number>) => string
  timeOf: (iso: string) => string
  onOpen: (workKey: string) => void
}>

/** 内部标识：命名空间前缀（`namespace:value`）、点分标识、规则信号键或 `· #` 拼接。 */
export function isInternalIdentifier(text: string): boolean {
  const value = text.trim()
  return (
    /^[a-z][a-z0-9_-]*(?::[A-Za-z0-9_.-]+)+$/u.test(value) ||
    /^signal\.[a-z0-9.-]+$/iu.test(value) ||
    /^[a-z0-9_-]+(\.[a-z0-9_-]+){2,}$/iu.test(value) ||
    value.includes('· #')
  )
}

/** 状态与结论：chip 优先（解不出退回该行状态词）；监看只对 running 行生效。返回值始终是**键**。 */
export function cardStatusPillOf(input: Readonly<{
  item: WorkLogListItem
  copy: HallCopy
  resolveText: AgentHallCardProps['resolveText']
}>): Readonly<{ tone: 'ok' | 'info' | 'muted' | 'warn' | 'bad'; labelKey: string }> {
  const { item, copy, resolveText } = input
  const monitor = monitorPillStateOf({ itemStatus: item.status, ...(item.monitor === undefined ? {} : { monitor: item.monitor }) })
  if (monitor === 'stalled') return { tone: 'warn', labelKey: 'agentHall.monitorStalled' }
  if (monitor === 'active') return { tone: 'info', labelKey: 'agentHall.status.running' }
  const chip = item.statusChip
  if (chip !== undefined && resolveHallKey(copy, chip.labelKey, resolveText) !== '') {
    return { tone: chip.tone, labelKey: chip.labelKey }
  }
  return { tone: toneOf(item.status), labelKey: `agentHall.status.${item.status}` }
}

export function AgentHallCard(props: AgentHallCardProps): ReactElement {
  const { item, detail, copy, roster, declarations, language, resolveText, timeOf } = props
  const declaration = declarations.find((entry) => entry.actorKey === item.actorKey)
  const enabled = declaration?.enabled !== false
  const roleTitle = actorTitleOf(roster, item.actorKey, language)
  const roleFallback = roleTitle === '' ? copy.actorUnknown : roleTitle
  const avatar = agentAvatarUrlOf(item.actorKey)
  const ring = actorRingStyleOf({ color: actorColorNameOf(roster, item.actorKey), enabled })

  const pill = cardStatusPillOf({ item, copy, resolveText })
  const statusLine = item.statusLine
  const statusLinePrefix = statusLine === undefined ? '' : resolveHallKey(copy, statusLine.prefixLabelKey, resolveText)
  const statusLineDetail =
    statusLine?.detailLabelKey === undefined ? '' : resolveHallKey(copy, statusLine.detailLabelKey, resolveText)
  const statusLineText =
    statusLinePrefix === '' ? '' : statusLineDetail === '' ? statusLinePrefix : `${statusLinePrefix} · ${statusLineDetail}`
  const conflictChip = item.statusConflict
  // 有 statusLine（旧卡面整行）就只画那一行；否则才退回通用冲突药丸行——同一个冲突不说两遍。
  const accountText =
    statusLineText !== ''
      ? statusLineText
      : conflictChip === undefined ? '' : resolveHallKey(copy, conflictChip.labelKey, resolveText)
  const accountTone = statusLine?.tone ?? conflictChip?.tone
  const records = item.recordCount ?? null
  const rawRuleTrigger = item.ruleTrigger ?? null
  const ruleTrigger = rawRuleTrigger !== null && !isInternalIdentifier(rawRuleTrigger) ? rawRuleTrigger : null
  const reconciled = item.detailRef.reconciled === true
  const broadcastLine = broadcastSummaryLineOf(item)
  const unavailable = [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]

  // 数据键优先走产品 resolveText；解析不出（返回键名）时壳只给空串，不把键名印上屏。
  const dataOf = (key: string, vars?: Record<string, string | number>): string => {
    let text = ''
    try {
      text = resolveText(key, vars)
    } catch {
      text = ''
    }
    return text === key ? '' : text
  }
  const { head: cardHead, subject: cardSubject } = cardHeadAndSubjectOf({
    actorKey: item.actorKey,
    roleTitle: roleFallback,
    titleKey: item.titleKey,
    titleParams: item.titleParams as Record<string, unknown> | undefined,
    resolve: (key, vars) => dataOf(key, vars),
    unavailable
  })
  const handoffNameOf = (actorKey: string): string => {
    const title = actorTitleOf(roster, actorKey, language)
    return title === '' ? copy.actorUnknown : title
  }
  const handoffLine =
    typeof item.handoffTo === 'string' && item.handoffTo.trim() !== ''
      ? fillHallParams(copy.handoffTo, { name: handoffNameOf(item.handoffTo) })
      : ''
  const acceptedLine =
    typeof item.acceptedFrom === 'string' && item.acceptedFrom.trim() !== ''
      ? fillHallParams(copy.acceptedFrom, { name: handoffNameOf(item.acceptedFrom) })
      : ''
  const monitorReason = monitorReasonOf({ itemStatus: item.status, ...(item.monitor === undefined ? {} : { monitor: item.monitor }) })
  const failureReason = failedReasonLineOf({
    status: item.status,
    payload: item.payload,
    summary: item.summary,
    unrecordedText: copy.failedReasonUnrecorded
  })
  const secondLine = hallSecondLineOf({ object: cardSubject, reason: monitorReason !== '' ? monitorReason : failureReason })

  return (
    <li data-actor={item.actorKey}>
      <button
        type="button"
        className="agent-hall__row agent-hall__card"
        aria-label={copy.openDetail}
        aria-expanded={detail?.workKey === item.workKey}
        onClick={() => props.onOpen(item.workKey)}
      >
        <span className="agent-hall__card-head">
          <span className="agent-hall__card-avatar" aria-hidden="true" style={ring}>
            {avatar === undefined ? (roleFallback.slice(0, 1)) : <img alt="" className="agent-hall__actor-avatar-img" src={avatar} />}
          </span>
          <span className="agent-hall__card-who">{cardHead}</span>
          <span className="agent-hall__card-time">{timeOf(item.occurredAt)}</span>
          <HallUsageLine copy={copy} tokens={item.tokens} />
          <StatusPill tone={pill.tone} labelKey={pill.labelKey} resolveText={(key) => resolveHallKey(copy, key, resolveText)} />
        </span>
        {secondLine.reason !== '' ? (
          <span className="agent-hall__card-title agent-hall__card-title--split">
            {secondLine.object === '' ? null : (
              <>
                <span className="agent-hall__card-object">{secondLine.object}</span>
                <span className="agent-hall__card-sep">{' · '}</span>
              </>
            )}
            <span className="agent-hall__card-reason">{secondLine.reason}</span>
          </span>
        ) : cardSubject === '' ? null : (
          <span className="agent-hall__card-title">{cardSubject}</span>
        )}
        {broadcastLine !== null ? (
          <span className="agent-hall__card-broadcast">{broadcastLine}</span>
        ) : failureReason !== '' ? null : item.summary === undefined || item.summary.trim() === '' ? null : (
          <span className="agent-hall__card-note">{item.summary.trim()}</span>
        )}
        {accountText !== '' ? (
          <span className="agent-hall__card-account" {...(accountTone === undefined ? {} : { 'data-tone': accountTone })}>{accountText}</span>
        ) : null}
        {handoffLine === '' ? null : <span className="agent-hall__card-handoff">{handoffLine}</span>}
        {acceptedLine === '' ? null : <span className="agent-hall__card-handoff">{acceptedLine}</span>}
        {item.deepReviewTransferred === true ? (
          <span className="agent-hall__transferred">{copy.transferredDeepReview}</span>
        ) : null}
        {records === null && !reconciled && ruleTrigger === null ? null : (
          <span className="agent-hall__card-foot">
            {records === null ? null : fillHallParams(copy.records, { count: records })}
            {ruleTrigger === null ? null : fillHallParams(copy.ruleTrigger, { rule: ruleTrigger })}
            {reconciled ? <span className="agent-hall__row-reconciled">{copy.reconciled}</span> : null}
          </span>
        )}
      </button>
    </li>
  )
}
