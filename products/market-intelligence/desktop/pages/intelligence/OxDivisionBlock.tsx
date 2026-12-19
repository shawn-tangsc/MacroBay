import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import {
  compareOxDivisionMembers, type OxDivisionMember, type OxDivisionMemberStatus
} from '@capabilities/event-watch/browser'
import { DivisionBackfillAction } from '../../features/macro/economic-calendar/DivisionBackfillAction'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import type { CalendarBackfillClient } from '../../shared/ipc/macroCalendarBackfillClient'
import { createOxDivisionClient } from '../../shared/ipc/oxDivisionClient'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { OX_DIVISION_TEXT_KEYS } from './oxDivisionText'
import './oxDivisionBlock.css'

/**
 * **情报页右列那块「丑牛事业部」**（用户 2026-12-10；Chief 定的宿位与形态）。
 *
 * 它不是殿：殿是全部生肖的动作流水；这块只回答「丑牛带的小弟现在怎么样」——
 * 位置在情报页右列、日历卡正下方，同列同宽，不新开列、不做抽屉、不当看板卡。
 *
 * 五条硬约束，全部有判据（`OxDivisionBlock.test.tsx`）：
 * 1. 标题行：`丑牛事业部` + 右侧「N 个在干」+ ⓘ + **「补今天缺的」**（那颗组件归日历线，这里只给宿位）；
 * 2. 成员行字段顺序与殿一致：名字 · 职责 · 药丸 · 最近动作与时间；1440 单行、1080/960 两行；
 *    默认 5 行，超出收进「还有 N 个」；
 * 3. 已归档收进「已归档 · N」，默认收起、灰行、不删；
 * 4. 空态「还没有小弟」、读失败「小弟名单读取失败」+ 重试——两句不同（「没有」与「拿不到」分开）；
 * 5. **只读**：数据只经 `oxDivision.members` 来，这块没有任何写入口（建/改状态/归档都在主进程）。
 */
export type OxDivisionBlockProps = Readonly<{
  locale: 'zh-CN' | 'en-US'
  /** 「补今天缺的」要的那份日历文案（宿位给，不在这里另写一句）。 */
  backfillText: EconomicCalendarText
  /** 只读成员读口；默认走 `oxDivision.members`（用例注入夹具）。 */
  readMembers?: () => Promise<readonly OxDivisionMember[]>
  /** 手动补采端口；默认走产品端口。 */
  backfillClient?: CalendarBackfillClient
  /** 行内时刻的格式（用例注入）；默认按壳层时区。 */
  timeOf?: (iso: string) => string
}>

const MAX_ROWS = 5

/** 五档状态的状态词键与药丸色（与殿同一套文案）。 */
const statusKeys: Readonly<Record<OxDivisionMemberStatus, string>> = Object.freeze({
  idle: OX_DIVISION_TEXT_KEYS.oxDivisionStatusIdle,
  working: OX_DIVISION_TEXT_KEYS.oxDivisionStatusWorking,
  done: OX_DIVISION_TEXT_KEYS.oxDivisionStatusDone,
  abandoned: OX_DIVISION_TEXT_KEYS.oxDivisionStatusAbandoned,
  archived: OX_DIVISION_TEXT_KEYS.oxDivisionStatusArchived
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
  const set = useCallback((key: string, params?: Record<string, string | number>): string => {
    const sentence = resolveProductTextKey(locale, key)
    if (params === undefined) return sentence
    return sentence.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
  }, [locale])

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
      <StatusPill tone={statusTones[member.status]} labelKey={statusKeys[member.status]} resolveText={set} />
    </span>
    {member.lastActionAt === undefined
      ? <span className="mi-ox-division__last" data-empty="true">{set(OX_DIVISION_TEXT_KEYS.oxDivisionLastAction)} · —</span>
      : <span className="mi-ox-division__last">
        {set(OX_DIVISION_TEXT_KEYS.oxDivisionLastAction)}
        {member.lastActionKey === undefined ? '' : ` · ${set(member.lastActionKey, member.lastActionParams)}`}
        {` · ${timeOf(member.lastActionAt)}`}
      </span>}
  </li>

  return <section className="business-card mi-ox-division" data-ox-division data-state={loadState}>
    <header className="mi-ox-division__head">
      <h3 className="mi-ox-division__title">{set(OX_DIVISION_TEXT_KEYS.oxDivision)}</h3>
      <span className="mi-ox-division__working">{set(OX_DIVISION_TEXT_KEYS.oxDivisionWorkingCount, { count: workingCount })}</span>
      <Popover labelKey={OX_DIVISION_TEXT_KEYS.oxDivisionInfoBody} resolveText={set}
        trigger={(triggerProps) => <IconButton {...triggerProps}
          ariaLabelKey={OX_DIVISION_TEXT_KEYS.oxDivisionInfoLabel} icon={Info} resolveText={set} size="sm" variant="plain" />} />
      <DivisionBackfillAction client={props.backfillClient} text={props.backfillText} />
    </header>

    {loadState === 'loading' ? <LoadingState label={set(OX_DIVISION_TEXT_KEYS.oxDivisionLoading)} layout="inline" size="sm" /> : null}
    {loadState === 'error' ? (
      <div className="mi-ox-division__error" data-members-state="unreadable" role="status">
        <span>{set(OX_DIVISION_TEXT_KEYS.oxDivisionMembersUnreadable)}</span>
        <button className="mi-ox-division__retry text-action" onClick={load} type="button">{set(OX_DIVISION_TEXT_KEYS.retry)}</button>
      </div>
    ) : null}
    {loadState !== 'ready' ? null : active.length === 0
      ? <p className="mi-ox-division__empty" data-members-state="empty">{set(OX_DIVISION_TEXT_KEYS.oxDivisionNoMembers)}</p>
      : <>
        <ol className="mi-ox-division__rows">{shown.map(row)}</ol>
        {hidden <= 0 ? null : (
          <button className="mi-ox-division__more text-action" onClick={() => setExpanded(true)} type="button">
            {set(OX_DIVISION_TEXT_KEYS.oxDivisionMore, { count: hidden })}
          </button>
        )}
      </>}

    {loadState !== 'ready' || archived.length === 0 ? null : (
      <details className="mi-ox-division__archived" data-archived="ox">
        <summary className="mi-ox-division__archived-head">
          {set(OX_DIVISION_TEXT_KEYS.oxDivisionArchived, { count: archived.length })}
        </summary>
        <ol className="mi-ox-division__rows mi-ox-division__rows--archived">{archived.map(row)}</ol>
      </details>
    )}
  </section>
}
