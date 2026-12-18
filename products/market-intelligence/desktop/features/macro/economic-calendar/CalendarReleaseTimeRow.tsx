import { useState, type ReactElement } from 'react'
import { Button, DatePicker } from 'antd'
import dayjs from 'dayjs'
import { Pencil } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { helpTrigger } from '@platform/ui/components/popover'
import type { MacroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { calendarDisplayDate } from '@capabilities/event-watch/ui'
import { CalendarBackfillQuery } from './CalendarBackfillQuery'
import type { CalendarBackfillItemView } from './useCalendarBackfill'
import type { EconomicCalendarText } from './economicCalendarText'
import { formatEconomicCalendarTime, resolveReleaseTimeWrite, toWallClock } from '@capabilities/event-watch/ui'

/**
 * **发布时间**这一行，两块正文共用一份（用户 2026-12-10「这个发布时间要支持修改」）。
 *
 * 原来它只长在官方事件正文里（`EconomicCalendarEventDetail`）。可读者点开的日期型事件——
 * 比如 12-09 的「议息会议」——在官方读口里没有行，抽屉把它交给来源正文
 * （`MarketCalendarEvents`），那一边根本没有「发布时间」这一格，于是「没有时刻」和「改不了」
 * 长成了同一件事。两处各画一份必然漂移（一份能改、一份不能），所以抽到这里，两块正文都渲染它。
 *
 * 值仍然是**读者看得懂的墙钟**：显示与编辑都按设置的时区，存的是它所指的那个瞬时，
 * 换算走 `Intl`（夏令时跟着走）。两种情形给理由而不是四舍五入到邻近整点：一个瞬时发生两次，
 * 编辑的两半互相矛盾。
 */
export type CalendarReleaseTimeValue = Readonly<{
  /** 有效时刻：源给的，或读者改过的；没有就是没有。 */
  scheduledAt?: string
  scheduledDate: string
  /**
   * 时刻从哪来。`convention-default`（惯例推算）与 `date-only`（源只给了日期）都**不是发布时刻**，
   * 只给日期并写「发布时间未公布」；`user-edited` 是读者自己改的，值后面标「你录入」。
   */
  source: 'official' | 'convention-default' | 'user-edited' | 'web-backfill' | 'date-only'
  /** 网上补录的域名（`source === 'web-backfill'` 时才有）。 */
  domain?: string
}>

/**
 * 能不能改：**写入口可用就显示铅笔**，判据只有这一处。
 *
 * 两件事同时成立才可写：① 这条事件有键（没有键就存不进去，画一颗按不动的铅笔比如实说不给更坏）；
 * ② 还没发布过（有实际值的那条，时刻已是历史，改它就是改过去）。与写入口同一个键：`eventKey`。
 */
export function canEditReleaseTime(input: Readonly<{ eventKey?: string; released: boolean }>): boolean {
  return input.eventKey !== undefined && input.eventKey.length > 0 && !input.released
}

export function CalendarReleaseTimeRow({ client, eventKey, value, released, onChanged, text, timeZone, timeZoneLabel, backfill }: {
  client: Pick<MacroEconomicCalendarClient, 'setReleaseTime' | 'clearReleaseTime'>
  eventKey: string
  value: CalendarReleaseTimeValue
  /** 这条是否已经有实际值：有就不给铅笔（改过去的是历史）。 */
  released: boolean
  onChanged: () => Promise<void>
  text: EconomicCalendarText
  timeZone: string
  timeZoneLabel: string
  /**
   * 行尾那颗「让丑牛去查」（用户 2026-12-10）。**手填过时刻时主进程不给入口**（available=false），
   * 这里照它的判断走，不自作主张再判一次——显示判据只有那一处。
   */
  backfill?: Readonly<{ view?: CalendarBackfillItemView; onSelect: () => void }>
}): ReactElement {
  const [editing, setEditing] = useState(false)
  /** Wall-clock text in the display zone; the picker is naive and interprets no zone. */
  const [draft, setDraft] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'rejected' | 'ambiguous'>('idle')
  const edited = value.source === 'user-edited'
  const shown = releaseTimeText(value, text, timeZone, timeZoneLabel)
  const editable = canEditReleaseTime({ eventKey, released })
  const resolveKey = useProductTextKey()

  const open = (): void => {
    /**
     * 编辑框的初值只取**真的时刻**：源只给了日期（`date-only`）或惯例推算的那一档没有时刻可填，
     * 预填就会把我们补出来的 `00:00Z`（换成北京时间就是早上八点）当成读者的起点——那还是编的时刻。
     * 编辑框从空开始，读者自己给一个。
     *
     * 有真的时刻时按设置的时区填（与保存那一路读回的是同一个时区）：以前按本机时区填，
     * 编辑框与存储差一个偏移。
     */
    const hasRealTime = value.scheduledAt !== undefined && value.source !== 'date-only' && value.source !== 'convention-default'
    setDraft(hasRealTime ? toWallClock(value.scheduledAt!, timeZone) ?? null : null)
    setState('idle')
    setEditing(true)
  }

  async function save(): Promise<void> {
    if (draft === null) return
    const decision = resolveReleaseTimeWrite(draft, timeZone)
    if (decision.kind === 'ambiguous') { setState('ambiguous'); return }
    if (decision.kind === 'invalid') { setState('rejected'); return }
    setState('saving')
    const result = await client.setReleaseTime({
      eventKey, scheduledAt: decision.instant, scheduledDate: decision.scheduledDate
    })
    if (result.state !== 'saved') { setState('rejected'); return }
    setState('saved')
    await onChanged()
    // A spring gap resolves forward, so the stored instant can differ from the text the reader
    // picked. Writing the correction back into the picker and leaving the row open is the only way
    // the reader sees what was stored: closing straight away would hide a value that changed.
    if (decision.correctedWallClock !== undefined) {
      setDraft(decision.correctedWallClock)
      return
    }
    setEditing(false)
  }

  async function restore(): Promise<void> {
    setState('saving')
    const result = await client.clearReleaseTime({ eventKey })
    if (result.state !== 'cleared') { setState('rejected'); return }
    setState('saved')
    setEditing(false)
    await onChanged()
  }

  /** 动作槽顺序固定 `[查询][编辑]`（界面设计 2026-12-10）：查询在前，铅笔在后。 */
  const queryButton = (): ReactElement | null => backfill === undefined ? null
    : <CalendarBackfillQuery
        ariaLabelKey="pages.intelligence.portal.calendar.details.backfill.queryTime"
        item="release-time"
        onSelect={() => backfill.onSelect()}
        resolveText={resolveKey}
        text={text}
        view={backfill.view}
      />

  return <div className="mi-economic-calendar__release-time" data-release-time-row={value.source}>
    <dt>{text.details.time}</dt>
    <dd>
      {editing
        ? <DatePicker
            allowClear={false}
            aria-label={text.details.editTime.label}
            className="mi-economic-calendar__release-time-picker"
            format="YYYY-MM-DD HH:mm"
            minuteStep={1}
            onChange={(picked) => { setDraft(picked === null ? null : picked.format('YYYY-MM-DDTHH:mm')); setState('idle') }}
            showTime={{ format: 'HH:mm' }}
            value={draft === null ? null : dayjs(draft)}
          />
        : editable
          ? <span className="mi-economic-calendar__release-time-value">
              {shown}
              {queryButton()}
              <IconButton
                ariaLabelKey="pages.intelligence.portal.calendar.details.editTime.label"
                icon={Pencil}
                onSelect={open}
                resolveText={resolveKey}
                size="sm"
              />
            </span>
          : <span className="mi-economic-calendar__release-time-value" data-release-time-fixed="true">{shown}
              {value.source === 'convention-default'
                ? <> {helpTrigger({ text: text.details.timeNotPublishedReason })}</>
                : null}
              {queryButton()}
            </span>}
      {editing
        ? <span className="mi-economic-calendar__release-time-actions">
            <Button aria-label={text.details.editTime.save} disabled={state === 'saving' || draft === null} onClick={() => void save()} size="small" type="primary">{text.details.editTime.save}</Button>
            {edited ? <Button aria-label={text.details.editTime.restore} disabled={state === 'saving'} onClick={() => void restore()} size="small">{text.details.editTime.restore}</Button> : null}
            <Button aria-label={text.details.editTime.cancel} onClick={() => { setEditing(false); setState('idle') }} size="small" type="text">{text.details.editTime.cancel}</Button>
          </span>
        : edited && editable ? <Button aria-label={text.details.editTime.restore} onClick={() => void restore()} size="small" type="text">{text.details.editTime.restore}</Button> : null}
      {state === 'saved' ? <span role="status">{text.details.editTime.saved}</span> : null}
      {state === 'rejected' ? <span role="alert">{text.details.editTime.rejected}</span> : null}
      {state === 'ambiguous' ? <span role="alert">{text.details.editTime.ambiguous}</span> : null}
    </dd>
  </div>
}

/**
 * The release time, always with where it came from.
 *
 * A time we filled in from the family's convention is not a time the source published, so it is
 * never printed bare: it carries a label saying so, exactly like the row labels the rest of this
 * board uses for a proxy or a synthesis. A published time needs no label, and with neither we print
 * the date and say the time is not published rather than borrowing a number.
 *
 * **日期型事件不出现钟点**（用户 2026-12-09）：源只给了日期时，把它补出来的 `00:00Z` 换算成
 * 早上八点就是编了一个时刻。所以日期型只写日期 + 「发布时间未公布」，一位钟点都不写。
 */
export function releaseTimeText(value: CalendarReleaseTimeValue, text: EconomicCalendarText, timeZone: string, timeZoneLabel: string): string {
  // 日期型（源只给日期）：**只给日期**。它那个补出来的 `00:00Z` 换成读者时区就是早上八点，
  // 印出来就是编了一个时刻（用户 2026-12-09 截图那条）。
  if (value.scheduledAt === undefined || value.source === 'date-only') {
    return `${value.scheduledDate} ${text.details.scheduledDateOnly}`
  }
  if (value.source === 'convention-default') return `${value.scheduledDate} ${text.details.timeNotPublished}`
  const time = `${calendarDisplayDate(value.scheduledAt, timeZone)} ${formatEconomicCalendarTime(value.scheduledAt, timeZone, timeZoneLabel)}`
  if (value.source === 'user-edited') return `${time}（${text.details.editedTime}）`
  // 网上补录单独一句（用户 2026-12-10）：读者手填与「我们上网查到的」不是一件事。
  if (value.source === 'web-backfill') {
    return `${time}（${value.domain === undefined
      ? text.details.webBackfillTime
      : text.details.webBackfillTimeDomain.replace('{domain}', value.domain)}）`
  }
  return time
}
