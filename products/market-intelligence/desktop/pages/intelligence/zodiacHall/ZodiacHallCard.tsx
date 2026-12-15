import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import { agentRoles } from '../../../../contracts/agentRoles'
import type { PostRunSource } from '../../../../contracts/postRunSource'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../../../../service/intelligence/store/workLogFacts'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogStore'
import { actorAvatarOf } from './avatars'
import { actorRingStyleOf } from './zodiacHallActorColors'
import { broadcastSummaryLineOf, cardHeadAndSubjectOf, failedReasonLineOf, hallSecondLineOf } from './zodiacHallCardLines'
import { monitorPillStateOf, monitorReasonOf } from './zodiacHallMonitor'
import { accountConflictOf, concludedStatusOf, postConclusionOf, runConclusionOf } from './postRunOutcome'
import { POST_RUN_TEXT } from './postRunDetail/postRunDetailText'
import { HALL_TEXT_KEYS, statusKey, toneOf } from './zodiacHallText'
import { HallUsageLine } from './zodiacHallUsage'

/**
 * 殿列表的一张卡（从 `ZodiacHall.tsx` 抽出：那个文件顶在 500 行门禁上）。
 *
 * 三处判据都在这里、不在壳里：
 * 1. **结论以账为准**（2026-12-12）：`runConclusionOf` + `concludedStatusOf`，与抽屉同一个投影；
 * 2. **失败行第二行带原因**（2026-12-13）：原因完整、对象让位（`hallSecondLineOf`）；
 * 3. **兜底监看三态**（2026-12-14）：记录还在跑时，`stalled` 改药丸为「停住了」、第二行给
 *    `monitor.reason` 原文；`settled` 与旧记录一律沿用记录终态（`zodiacHallMonitor`）。
 */
export type ZodiacHallCardProps = Readonly<{
  item: WorkLogListItem
  /** 这一单的账（发帖单才有）；`undefined` ＝还没读到，退回工作记录。 */
  account: PostRunSource | null | undefined
  /** 已经带参数替换的文案解析器（殿那一层做替换）。 */
  set: (key: string, params?: Record<string, string | number>) => string
  timeOf: (iso: string) => string
  detail: WorkLogDetail | null
  onOpen: (workKey: string) => void
}>

/** 内部标识（work_key / 规则码）：读者做不了任何事——列表与正文不显示；详情「出处」只给 workKey。 */
function isInternalIdentifier(text: string): boolean {
  const value = text.trim()
  return /^(broadcast|askbot|run|trigger|briefing):/u.test(value)
    || /^signal\.[a-z0-9.-]+$/iu.test(value)
    || /^[a-z0-9_-]+(\.[a-z0-9_-]+){2,}$/iu.test(value)
    || value.includes('· #')
}

export function ZodiacHallCard(props: ZodiacHallCardProps): ReactElement {
  const { item, account, set, timeOf, detail } = props
  const role = agentRoles.find((entry) => entry.agentId === item.actorKey)
  const avatar = actorAvatarOf(item.actorKey)
  // 结论以账为准（2026-12-12）：与抽屉共用 runConclusionOf，工作记录只作附注。
  const conclusion = runConclusionOf({ account })
  const accountConflict = accountConflictOf({ account, workLogStatus: item.status })
  const concludedStatus = concludedStatusOf(item.status, conclusion)
  const records = item.recordCount ?? null
  const rawRuleTrigger = item.ruleTrigger ?? null
  const ruleTrigger = rawRuleTrigger !== null && !isInternalIdentifier(rawRuleTrigger) ? rawRuleTrigger : null
  const reconciled = typeof item.detailRef.reconciled === 'boolean' && item.detailRef.reconciled
  /** 播报行的数据行（期次 · 发布日 · 摘要）；非播报行或没有摘要时 null。 */
  const broadcastLine = broadcastSummaryLineOf(item)
  // 动作与句式的词表都在 i18n 一处；拼接在 zodiacHallCardLines（组件已到 500 行上限）。
  const { head: cardHead, subject: cardSubject } = cardHeadAndSubjectOf({
    actorKey: item.actorKey, roleTitle: role?.title ?? item.actorKey, titleKey: item.titleKey,
    titleParams: item.titleParams as Record<string, unknown> | undefined,
    resolve: set, unavailable: [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]
  })
  /**
   * 兜底监看（用户 2026-12-14）：记录还在跑时药丸跟 `monitor.state` 走；停住的原因放第二行。
   * 记录已终态就不许被上一轮写回的 `active` 盖住（`zodiacHallMonitor` 一处判）。
   */
  const monitorPill = monitorPillStateOf({
    itemStatus: item.status,
    ...(item.monitor === undefined ? {} : { monitor: item.monitor })
  })
  const monitorReason = monitorReasonOf({
    itemStatus: item.status,
    ...(item.monitor === undefined ? {} : { monitor: item.monitor })
  })
  /**
   * 失败行的第二行必须带原因（用户 2026-12-13 真机：只有对象、没有原因）。
   * 只对终态 failed / refused 生效；成功 / 进行中保持原样。
   */
  const failureReason = failedReasonLineOf({
    status: concludedStatus,
    payload: item.payload,
    summary: item.summary,
    unrecordedText: set(HALL_TEXT_KEYS.failedReasonUnrecorded)
  })
  /**
   * 第二行拆成两段（用户 2026-12-14：一行放不下时**保原因、截对象**）。
   * 停住行用 `monitor.reason` 顶替失败原因，同一个拆法：原因永远完整、不加省略号。
   */
  const secondLine = hallSecondLineOf({ object: cardSubject, reason: monitorReason !== '' ? monitorReason : failureReason })
  return (
    <li data-actor={item.actorKey}>
      <button type="button" className="zodiac-hall__row zodiac-hall__card" aria-label={set(HALL_TEXT_KEYS.openDetail)} aria-expanded={detail?.workKey === item.workKey ? true : false} onClick={() => props.onOpen(item.workKey)}>
        <span className="zodiac-hall__card-head">
          <span className="zodiac-hall__card-avatar" aria-hidden="true" style={actorRingStyleOf({ actorKey: item.actorKey, enabled: role?.enabled !== false })}>{avatar === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={avatar} />}</span>
          <span className="zodiac-hall__card-who">{cardHead}</span>
          <span className="zodiac-hall__card-time">{timeOf(item.occurredAt)}</span>
          <HallUsageLine resolveText={set} tokens={item.tokens} />
          {monitorPill === 'stalled'
            ? <StatusPill tone="warn" labelKey={HALL_TEXT_KEYS.monitorStalled} resolveText={set} />
            : monitorPill === 'active'
              ? <StatusPill tone="info" labelKey={statusKey('running')} resolveText={set} />
              : item.workKey.startsWith('postgen:')
                ? (() => {
                  // 稿那条轴（用户 2026-12-14）：有成品＝成稿成功，投递失败不改这颗药丸。
                  const postConclusion = postConclusionOf({ payload: item.payload, status: item.status })
                  // 判「不能出」是合格结论（本次不写，黄），不许并进失败。
                  const tone = postConclusion === 'ok' ? 'ok' : postConclusion === 'run' ? 'info' : postConclusion === 'refused' ? 'warn' : 'bad'
                  const labelKey = postConclusion === 'ok'
                    ? POST_RUN_TEXT.outcome.ok
                    : postConclusion === 'run' ? POST_RUN_TEXT.outcome.run : postConclusion === 'refused' ? POST_RUN_TEXT.outcome.refused : POST_RUN_TEXT.outcome.fail
                  return <StatusPill tone={tone} labelKey={labelKey} resolveText={set} />
                })()
                : <StatusPill tone={toneOf(concludedStatus as WorkLogListItem['status'])} labelKey={statusKey(concludedStatus as WorkLogListItem['status'])} resolveText={set} />}
        </span>
        {secondLine.reason !== ''
          ? <span className="zodiac-hall__card-title zodiac-hall__card-title--split">
            {secondLine.object === ''
              ? null
              : <>
                <span className="zodiac-hall__card-object">{secondLine.object}</span>
                <span className="zodiac-hall__card-sep">{' · '}</span>
              </>}
            <span className="zodiac-hall__card-reason">{secondLine.reason}</span>
          </span>
          : cardSubject === ''
            ? null
            : <span className="zodiac-hall__card-title">{cardSubject}</span>}
        {/*
          第二行：播报行走**数据行**（期次 · 发布日 · 摘要，Chief 2026-12-11）——
          缺摘要整行不渲染，摘要已经在这一行里，就不再画普通摘要行（否则同一句两遍）。
          其余行只显示写侧给的**真摘要**（payload.summary）：缺席 / 空串整行不渲染，
          不留空槽；截断交给 CSS 的两行 clamp，`pre-line` 保留写侧换行。
        */}
        {broadcastLine !== null
          ? <span className="zodiac-hall__card-broadcast">{broadcastLine}</span>
          : failureReason !== ''
            ? null
            : item.summary === undefined || item.summary.trim() === ''
              ? null
              : <span className="zodiac-hall__card-note">{item.summary.trim()}</span>}
        {conclusion === 'ok' || conclusion === 'partial' ? (
          <span className="zodiac-hall__card-account">
            {set(HALL_TEXT_KEYS.accountSent)}
            {accountConflict ? ` · ${set(HALL_TEXT_KEYS.accountConflict)}` : ''}
          </span>
        ) : null}
        {item.deepReviewTransferred === true
          ? <span className="zodiac-hall__transferred">{set(HALL_TEXT_KEYS.transferredDeepReview)}</span>
          : null}
        {records === null && !reconciled && ruleTrigger === null ? null : (
          <span className="zodiac-hall__card-foot">
            {records === null ? null : set(HALL_TEXT_KEYS.records, { count: records })}
            {ruleTrigger === null ? null : set(HALL_TEXT_KEYS.ruleTrigger, { rule: ruleTrigger })}
            {reconciled ? <span className="zodiac-hall__row-reconciled">{set(HALL_TEXT_KEYS.reconciled)}</span> : null}
          </span>
        )}
      </button>
    </li>
  )
}
