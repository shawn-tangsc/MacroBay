import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import {
  compareOxDivisionMembers,
  type OxDivisionMember,
  type OxDivisionMemberStatus
} from '../../contracts/oxDivision'
import { DivisionBackfillAction } from '../economic-calendar/DivisionBackfillAction'
import type { EconomicCalendarText } from '../economic-calendar/economicCalendarText'
import { macroEconomicCalendarClient } from '../read/macroEconomicCalendarClient'
import type { CalendarBackfillClient } from '../read/macroCalendarBackfillClient'
import { createOxDivisionClient } from '../read/oxDivisionClient'
import {
  resolveOxDivisionLastActionText,
  resolveOxDivisionText,
  type OxDivisionLocale,
  type OxDivisionText
} from './oxDivisionText'
import './oxDivisionBlock.css'

/**
 * **「丑牛事业部」只读块**（用户 2026-12-10；Chief 定宿位与形态）。
 *
 * 它是 event-watch 的 UI 件：数据全部经 `oxDivision.members`（`createOxDivisionClient`）来，
 * 文案自带（`oxDivisionText`），不 import 产品文案表；被 macro-research 的
 * `MacroIndicatorDrawer` 直接挂进右列、日历卡正下方。
 *
 * 五条硬约束，全部有判据（`OxDivisionBlock.test.tsx`）：
 * 1. 标题行：`丑牛事业部` + 右侧「N 个在干」+ ⓘ + **「补今天缺的」**（同一颗能力内组件）；
 * 2. 成员行字段顺序与殿一致：名字 · 职责 · 药丸 · 最近动作与时间；1440 单行、1080/960 两行；
 *    默认 5 行，超出收进「还有 N 个」；
 * 3. 已归档收进「已归档 · N」，默认收起、灰行、不删；
 * 4. 空态「还没有小弟」、读失败「小弟名单读取失败」+ 重试——两句不同（「没有」与「拿不到」分开）；
 * 5. **只读**：数据只经 `oxDivision.members` 来，这块没有任何写入口（建/改状态/归档都在主进程）。
 */
export type OxDivisionBlockProps = Readonly<{
  locale: OxDivisionLocale
  /** 「补今天缺的」要的那份日历文案（宿主给，不在这里另写一句）。 */
  backfillText: EconomicCalendarText
  /** 只读成员读口；默认走 `oxDivision.members`（用例注入夹具）。 */
  readMembers?: () => Promise<readonly OxDivisionMember[]>
  /** 手动补采端口；默认走能力客户端。 */
  backfillClient?: CalendarBackfillClient
  /** 行内时刻的格式（用例注入）；默认按壳层时区。 */
  timeOf?: (iso: string) => string
}>

const MAX_ROWS = 5

const statusTextKeys: Readonly<Record<OxDivisionMemberStatus, keyof OxDivisionText>> = Object.freeze({
  idle: 'statusIdle',
  working: 'statusWorking',
  done: 'statusDone',
  abandoned: 'statusAbandoned',
  archived: 'statusArchived'
})

const statusTones: Readonly<Record<OxDivisionMemberStatus, 'ok' | 'info' | 'muted' | 'warn'>> = Object.freeze({
  idle: 'muted',
  working: 'info',
  done: 'ok',
  abandoned: 'warn',
  archived: 'muted'
})

export function OxDivisionBlock(props: OxDivisionBlockProps): ReactElement {
  const { locale } = props
  const timeZone = useShellTimeZone()
  const readMembers = useMemo(
    () => props.readMembers ?? createOxDivisionClient().members,
    [props.readMembers]
  )
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  const resolveText = useCallback(
    (key: string): string => resolveOxDivisionText(locale, key as keyof OxDivisionText),
    [locale]
  )

  const [members, setMembers] = useState<readonly OxDivisionMember[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [expanded, setExpanded] = useState(false)

  const load = useCallback(() => {
    setLoadState('loading')
    void readMembers().then((next) => {
      setMembers(next)
      setLoadState('ready')
    }).catch(() => {
      // 读不到 ≠ 没有：画空名单会把这句谎话留在页面上（「没有」与「拿不到」必须分开）。
      setMembers([])
      setLoadState('error')
    })
  }, [readMembers])
  useEffect(() => { load() }, [load])

  const ordered = useMemo(() => [...members].sort(compareOxDivisionMembers), [members])
  const active = ordered.filter((member) => member.status !== 'archived')
  const archived = ordered.filter((member) => member.status === 'archived')
  /**
   * **在干几条 = 手上的活数**（用户 2026-12-13：成员只有两只，同一只可领多条）。
   * 拿「状态是 working 的成员只数」当在干数，一只领三条只会显示 1。
   */
  const workingCount = active.reduce((total, member) => total + (member.activeTasks ?? []).length, 0)
  const shown = expanded ? active : active.slice(0, MAX_ROWS)
  const hidden = active.length - shown.length

  const row = (member: OxDivisionMember): ReactElement => <li className="mi-ox-division__row"
    data-member={member.memberId} data-status={member.status} key={member.memberId}>
    <span className="mi-ox-division__name">{member.name}</span>
    <span className="mi-ox-division__duty">{member.duty}</span>
    <span className="mi-ox-division__pill">
      <StatusPill tone={statusTones[member.status]} labelKey={statusTextKeys[member.status]} resolveText={resolveText} />
    </span>
    {member.lastActionAt === undefined
      ? <span className="mi-ox-division__last" data-empty="true">{resolveText('lastAction')} · —</span>
      : <span className="mi-ox-division__last">
        {resolveText('lastAction')}
        {member.lastActionKey === undefined ? '' : ` · ${resolveOxDivisionLastActionText(locale, member.lastActionKey, member.lastActionParams)}`}
        {` · ${timeOf(member.lastActionAt)}`}
      </span>}
  </li>

  return <section className="business-card mi-ox-division" data-ox-division data-state={loadState}>
    <header className="mi-ox-division__head">
      <h3 className="mi-ox-division__title">{resolveText('title')}</h3>
      <span className="mi-ox-division__working">{resolveOxDivisionText(locale, 'workingCount', { count: workingCount })}</span>
      <Popover labelKey="infoBody" resolveText={resolveText}
        trigger={(triggerProps) => <IconButton {...triggerProps}
          ariaLabelKey="infoLabel" icon={Info} resolveText={resolveText} size="sm" variant="plain" />} />
      <DivisionBackfillAction client={props.backfillClient ?? macroEconomicCalendarClient} text={props.backfillText} />
    </header>

    {loadState === 'loading' ? <LoadingState label={resolveText('loading')} layout="inline" size="sm" /> : null}
    {loadState === 'error' ? (
      <div className="mi-ox-division__error" data-members-state="unreadable" role="status">
        <span>{resolveText('membersUnreadable')}</span>
        <button className="mi-ox-division__retry text-action" onClick={load} type="button">{resolveText('retry')}</button>
      </div>
    ) : null}
    {loadState !== 'ready' ? null : active.length === 0
      ? <p className="mi-ox-division__empty" data-members-state="empty">{resolveText('noMembers')}</p>
      : <>
        <ol className="mi-ox-division__rows">{shown.map(row)}</ol>
        {hidden <= 0 ? null : (
          <button className="mi-ox-division__more text-action" onClick={() => setExpanded(true)} type="button">
            {resolveOxDivisionText(locale, 'more', { count: hidden })}
          </button>
        )}
      </>}

    {loadState !== 'ready' || archived.length === 0 ? null : (
      <details className="mi-ox-division__archived" data-archived="ox">
        <summary className="mi-ox-division__archived-head">
          {resolveOxDivisionText(locale, 'archived', { count: archived.length })}
        </summary>
        <ol className="mi-ox-division__rows mi-ox-division__rows--archived">{archived.map(row)}</ol>
      </details>
    )}
  </section>
}
