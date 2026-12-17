/**
 * 壳层殿的详情抽屉骨架（B2b，§9.8）：页面级 portal，只给骨架——22px 头像+色环、与卡片同源的标题、
 * 关闭、空内容槽（由注册表解析）、可选底部栏（不传就不渲染、不占位）。
 *
 * 内容由平台详情注册表（`platform/agent-hall/desktop/detailRegistry`）按 kind 解析；
 * kind 取所属主代理人（`hallDetailKindOf(actorKey, leadOf)`）；没注册就不画（不写占位字）。
 */
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo } from 'react'
import { X } from 'lucide-react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { IconButton } from '@platform/ui/components/icon-button'
import { StatusPill } from '@platform/ui/components/status-pill'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '@platform/agent-hall/read/workLogFacts'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'
import { hallDetailKindOf, resolveHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'

import { latestWorkLogItemOf } from './latest'
import { cardStatusPillOf } from './AgentHallCard'
import { actorRingStyleOf } from './actorColors'
import { lastProgressOf } from './monitor'
import { cardHeadAndSubjectOf } from './cardLines'
import { actorColorNameOf, actorTitleOf, type HallDeclarations, type HallRoster } from './roster'
import { fillHallParams, platformHallResolveText, resolveHallKey, type HallCopy } from './text'
import './taskDetailDrawer.css'


export function TaskDetailDrawer(props: Readonly<{
  detail: WorkLogDetail | null
  copy: HallCopy
  roster: HallRoster
  declarations: HallDeclarations
  language: AppLanguage
  resolveText: (key: string, params?: Record<string, string | number>) => string
  onClose: () => void
  footer?: React.ReactNode
  timeOf?: (iso: string) => string
  leadOf?: (actorKey: string) => string | undefined
}>): React.ReactElement | null {
  const { detail, copy, roster, language, resolveText: baseResolveText, onClose } = props
  const resolveText = platformHallResolveText(language, baseResolveText)
  const timeZone = useShellTimeZone()
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  const item = detail === null ? undefined : latestWorkLogItemOf(detail.items)

  const onKey = useCallback((event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose()
  }, [onClose])
  useEffect(() => {
    if (detail === null) return undefined
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [detail, onKey])

  const dataOf = (key: string, vars?: Record<string, string | number>): string => {
    let text = ''
    try {
      text = resolveText(key, vars)
    } catch {
      text = ''
    }
    return text === key ? '' : text
  }

  const head = useMemo(() => {
    if (item === undefined) return ''
    const roleTitle = actorTitleOf(roster, item.actorKey, language)
    return cardHeadAndSubjectOf({
      actorKey: item.actorKey,
      roleTitle: roleTitle === '' ? copy.actorUnknown : roleTitle,
      titleKey: item.titleKey,
      titleParams: item.titleParams as Record<string, unknown>,
      resolve: dataOf,
      unavailable: [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]
    }).head
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, roster, language, copy])

  if (detail === null || item === undefined) return null

  const kind = hallDetailKindOf(item.actorKey, props.leadOf)
  const renderer = resolveHallDetailContent(kind)
  const resolve = (key: string, params?: Record<string, string | number>): string => resolveText(key, params)
  // 业务渲染器返回 null（这一类记录的数据缺席）＝它渲染不了：退回通用默认块，不留空槽。
  const content =
    renderer === undefined ? null : (renderer(detail, resolve) ?? resolveHallDetailDefault(kind)?.(detail, resolve) ?? null)
  const avatar = agentAvatarUrlOf(item.actorKey)
  const declaration = props.declarations.find((entry) => entry.actorKey === item.actorKey)
  const ring = actorRingStyleOf({ color: actorColorNameOf(roster, item.actorKey), enabled: declaration?.enabled !== false })
  const pill = cardStatusPillOf({ item, copy, resolveText })
  const lastProgress = lastProgressOf({ itemStatus: item.status, ...(item.monitor === undefined ? {} : { monitor: item.monitor }) })
  const progressAt = lastProgress === undefined ? '' : timeOf(lastProgress.at).trim()
  const progressText = lastProgress === undefined || progressAt === ''
    ? ''
    : [fillHallParams(copy.lastProgress, { time: progressAt }), lastProgress.reason].filter((part) => part !== '').join(' · ')
  const handoffNameOf = (actorKey: string): string => {
    const title = actorTitleOf(roster, actorKey, language)
    return title === '' ? copy.actorUnknown : title
  }
  const relationLines = [
    typeof item.handoffTo === 'string' && item.handoffTo.trim() !== ''
      ? fillHallParams(copy.handoffTo, { name: handoffNameOf(item.handoffTo) })
      : '',
    typeof item.acceptedFrom === 'string' && item.acceptedFrom.trim() !== ''
      ? fillHallParams(copy.acceptedFrom, { name: handoffNameOf(item.acceptedFrom) })
      : ''
  ].filter((line) => line !== '')
  const host = typeof document === 'undefined' ? null : document.body
  if (host === null) return null
  return createPortal(
    <>
      <div className="agent-task-detail__mask" onClick={onClose} aria-hidden="true" />
      <aside className="agent-task-detail" role="dialog" aria-label={head} data-detail-work-key={detail.workKey} style={ring}>
        <header className="agent-task-detail__head">
          <span className="agent-task-detail__avatar" aria-hidden="true">
            {avatar === undefined ? null : <img alt="" className="agent-task-detail__avatar-img" src={avatar} />}
          </span>
          <span className="agent-task-detail__title">{head}</span>
          <StatusPill tone={pill.tone} labelKey={pill.labelKey} resolveText={(key) => resolveHallKey(copy, key, resolveText)} />
          <IconButton
            ariaLabelKey="agentHall.close"
            icon={X}
            size="sm"
            onSelect={onClose}
            resolveText={(key) => resolveHallKey(copy, key, resolveText)}
          />
        </header>
        <div className="agent-task-detail__body" data-detail-slot="content">
          {relationLines.map((line) => (
            <p className="agent-task-detail__handoff" key={line}>{line}</p>
          ))}
          {progressText === '' ? null : <p className="agent-task-detail__progress">{progressText}</p>}
          {content}
        </div>
        {props.footer === undefined ? null : (
          <footer className="agent-task-detail__footer" data-detail-slot="footer">{props.footer}</footer>
        )}
      </aside>
    </>,
    host
  )
}
