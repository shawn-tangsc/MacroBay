import { useEffect, useRef, useState } from 'react'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'
import { calendarUpcomingPolicy } from './calendarUpcomingPolicy'
import { type MarketCalendarDayNotesState } from './readMarketCalendarMonth'
import { readMonthOnce } from './monthReadOnce'
import type { MarketCalendarDayNote, MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { calendarDisplayDate } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { toCardEventFromOfficial, toCardEventFromProvider, withoutOfficialDuplicates } from './calendarCardEventProjection'
import { countryNameOf } from '../../../service/intelligence/macro-calendar/rendering/marketCalendarEventListRead'
import { attachReactions, reactionAnchors, type CalendarCardReaction } from './calendarCardReaction'
import { projectUpcomingCalendarCard, type CalendarCardEvent, type CalendarCardProjection } from './projectUpcomingCalendarCard'
import { useDataChangeRevision } from './useDataChangeRevision'
import { withQueryDeadline } from '../../shared/ipc/queryDeadline'

/**
 * Feeds the card from the calendar the page already has, read-only.
 *
 * Two existing month queries, one per route, and nothing else: no refresh, no polling, no
 * cache, no new IPC. The calendar page's own hook is not reused because it covers only the
 * 0xRouter route and carries a refresh state machine the card has no use for.
 *
 * Any failure degrades to `unavailable` rather than to an empty window, so "we could not read
 * this" never looks like "nothing is scheduled".
 *
 * 例外只有一处，且方向相反：**有行**时一路读不到不降级（官方读不到、市源有行是「缺一半的读」，
 * 不是错误页）。没有行时任一源没读到就不许判成「空」——两路都读到且都为空才是真的空。
 */

/**
 * 一条市场日历事件属于哪个日历来源：`eventType` 与三个 feed 身份一一对应。
 * 官方腿的事件自带 `providerIds`，不需要这张表。
 *
 * 位置仍是三个（三类事件都要能反查到源），但三条 feed 由同一次采集产出——它是映射，
 * 不是采集清单；采集清单是 `marketCalendarPublicPolicy.collectionFeeds` 那一条。
 */
const MARKET_FEED_BY_EVENT_TYPE: Readonly<Record<string, string>> = {
  'economic-indicator': 'macro-calendar-narwhal-economic-data',
  'financial-event': 'macro-calendar-narwhal-financial-events',
  'central-bank-activity': 'macro-calendar-narwhal-central-bank-activities'
}

/**
 * 这一屏的来源处境（三态，判据来自投影，不由页面现算）：
 * - `missing`：这块面板里一个日历来源都没有（注册表/配置里没有）；
 * - `disabled`：有来源，但一条都没启用；
 * - `available`：至少一条已启用——此时卡片只画**已启用来源**的事件，部分可用就照画。
 */
export type CalendarCardSourcesState = 'missing' | 'disabled' | 'available'

/**
 * 这一屏的日历来源与它们的启停。**只读投影**（面板视图），不自己猜「没配置」。
 * 读不到配置时返回 `known: false`：那时不过滤、也不把卡片判成三态之一——配置读失败不是日历读不到。
 */
async function readEnabledCalendarSources(): Promise<Readonly<{ all: readonly string[]; on: readonly string[]; known: boolean }>> {
  try {
    const view = await intelligenceSourcesClient.getPanelView('economic-calendar')
    if (view === undefined) return { all: [], on: [], known: false }
    const sources = view.providers.flatMap(provider => provider.sources)
    return { all: sources.map(source => source.sourceId), on: sources.filter(source => source.enabled).map(source => source.sourceId), known: true }
  } catch { return { all: [], on: [], known: false } }
}

/** No rows yet. `empty` is the projection's own word for "read, nothing in the window". */
const emptyProjection: CalendarCardProjection = { today: [], upcoming: [], state: 'empty' }

/**
 * What the card is doing, as three states.
 *
 * `loading` must never be spelled `unavailable`: the first frame of a slow read is not a failure,
 * and a card that opens on «读取失败 + 重试» then flips to data teaches the reader to distrust the
 * failure state itself. A refresh that fails keeps the rows it already has and says they are the
 * previous readings (`stale`) instead of falling back to the error screen.
 */
export type CalendarCardLoadState = 'loading' | 'ready' | 'error'

export type CalendarCardDataState = Readonly<{
  projection: CalendarCardProjection
  state: CalendarCardLoadState
  /** 来源三态：没配置 / 没启用 / 至少一条可用（卡片据此决定整卡一句还是照画）。 */
  sourcesState: CalendarCardSourcesState
  /** The rows on screen are from an earlier successful read; the newest attempt failed. */
  stale: boolean
  /**
   * 卡级日状态槽的**输入**：读者「今天」是哪一天（按显示时区算），以及这一次读带回来的按天标记。
   *
   * **只透传、不解释**：判定在 `calendarDayStatusSlot` 一处，卡片只照它画。字段缺省＝这条写入路径
   * 没带上（旧快照），不许补成任何一个默认态。
   */
  calendarExtras: Readonly<{
    today: string
    dayNotes?: readonly MarketCalendarDayNote[]
    dayNotesState?: MarketCalendarDayNotesState
    /** 当月期权到期规模（R46）：一天一条，与 `dayNotes` 同一次月读带回来。 */
    optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  }>
  reload: () => void
}>

/** 「±30 分」反应的读取器，由页面注入（它才拥有跨资产那条查询与它的客户端）。 */
export type CalendarCardReactionReader = (instant: string) => Promise<CalendarCardReaction | undefined>

/**
 * The months the card's own window reaches, not a pair around the current month.
 *
 * The window is `releasedWindowDays` back and `upcomingWindowDays` ahead, so on the first days of
 * a month it reaches into the month before: on 11-02 the releases of 10-30 and 10-31 are three
 * days old and still news. Reading only the current month (plus the next one) made those
 * releases unreachable and the «最近已公布» section empty exactly when a month turned over —
 * the reader saw an empty section instead of a value that exists.
 *
 * Bounded by the window itself, so at most three months even across a February boundary.
 */
export function calendarCardMonths(asOf: string): readonly string[] {
  const dayMs = 24 * 60 * 60 * 1_000
  const from = new Date(Date.parse(asOf) - calendarUpcomingPolicy.releasedWindowDays * dayMs).toISOString().slice(0, 7)
  const to = new Date(Date.parse(asOf) + calendarUpcomingPolicy.upcomingWindowDays * dayMs).toISOString().slice(0, 7)
  const months: string[] = []
  let [year, index] = from.split('-').map(Number) as [number, number]
  for (;;) {
    const month = `${year}-${String(index).padStart(2, '0')}`
    months.push(month)
    if (month >= to) break
    if (index === 12) { year += 1; index = 1 } else index += 1
  }
  return months
}

export function useCalendarCardData({ asOf, locale = 'zh', reloadKey = 0, readReaction }: Readonly<{
  asOf: string; locale?: 'zh' | 'en'; reloadKey?: number
  /**
   * 读了才有「±30 分」那一行（原型 ④）。不注入、读失败、读回来是空，都是"卡片不画这一行"——
   * 一次跨资产读的缺席，绝不能让日历自己少一行。
   */
  readReaction?: CalendarCardReactionReader
}>): CalendarCardDataState {
  const [snapshot, setSnapshot] = useState<Readonly<{ projection: CalendarCardProjection; stale: boolean }>>()
  const [state, setState] = useState<CalendarCardLoadState>('loading')
  const [sourcesState, setSourcesState] = useState<CalendarCardSourcesState>('available')
  const [attempt, setAttempt] = useState(reloadKey)
  const [dayNotesState, setDayNotesState] = useState<MarketCalendarDayNotesState>()
  const [dayNotes, setDayNotes] = useState<readonly MarketCalendarDayNote[]>()
  const [optionsExpiry, setOptionsExpiry] = useState<readonly MarketCalendarOptionsExpiry[]>()
  // 「今天」按**显示时区**算，与迷你日历同一处口径（`calendarDisplayDate`）：换时区后跟着变。
  const timeZone = useShellTimeZone()
  const today = calendarDisplayDate(asOf, timeZone)
  // 日历来源采集写库 → 重读这一窗；读数不会因此清空（下面那条已有：有行就留着，失败标 stale）。
  const revision = useDataChangeRevision({ panel: 'economic-calendar' })
  /**
   * 读者按下的「重试」（`reload()`）：只有它会越过「同一个月刚失败就不重发」的窗口
   * （Chief 2026-12-10 止血流）。后台重读（采集写库、定时）不带这个意图，失败就该停下。
   */
  const userRetry = useRef(false)
  useEffect(() => {
    let live = true
    // With rows on screen a re-read does not blank them: they stay until the new answer arrives
    // (or stays failed, which marks them stale below). Without rows, the first frame is loading.
    setState(current => current === 'ready' ? 'ready' : 'loading')
    // 来源启停是**投影**的事：读一次面板视图，按 `sourceId` 判断哪些日历来源现在启用。
    // 读不到配置时不做过滤，也不因此把卡片降级——配置读失败不是「日历读不到」。
    const sourcesRead = readEnabledCalendarSources().then((enabled) => {
      if (live) {
        // 配置读不到（`known:false`）不落「没配置」：那是把「不知道」说成「你没有」。
        setSourcesState(!enabled.known ? 'available'
          : !enabled.all.length ? 'missing'
            : enabled.on.length === 0 ? 'disabled' : 'available')
      }
      return enabled
    })
    const months = calendarCardMonths(asOf)
    void Promise.all(months.map(async month => {
      const [official, market] = await Promise.all([
        withQueryDeadline(macroEconomicCalendarClient.queryMonth({ month, asOf })),
        // Paged: reading one page hid the provider's later days from the card.
        withQueryDeadline(readMonthOnce(marketCalendarClient, { month, locale, asOf },
          userRetry.current ? { retry: true } : undefined))
      ])
      /**
       * 官方腿：先去掉与标准表**同一场发布**的行（同一场两路各列一遍，用户 2026-11-25 看到的
       * 「未知国家 核心 PCE / GDP / PCE 物价」就是官方腿的族行）。市场读失败时不做这个判断——
       * 没有标准表可对照，删掉就可能少一条发布。
       *
       * 国家：官方这条路只有美国（契约字面量 `'US'`），照抄并把名字按界面语言解好；
       * 丢掉它，卡片就会把「美国的核心 PCE」画成「未知国家」。
       */
      const officialEvents = official.state === 'available'
        ? withoutOfficialDuplicates(official.events, market?.events ?? [])
        : []
      const events: CalendarCardEvent[] = officialEvents.map(view => toCardEventFromOfficial({
        ...view,
        ...(countryNameOf(view.countryCode, locale) === null ? {} : { countryName: countryNameOf(view.countryCode, locale)! })
      }))
      if (market !== null) {
        events.push(...market.events.map(event => ({
          ...toCardEventFromProvider({ ...event, eventNameKey: event.eventNameKey }),
          ...(MARKET_FEED_BY_EVENT_TYPE[event.eventType] === undefined ? {} : { sourceIds: [MARKET_FEED_BY_EVENT_TYPE[event.eventType]!] })
        })))
      }
      // A month that answered `unavailable` is a failed read, not an empty window. Losing the
      // provider route only costs its rows (it is the extra route); losing the official route for
      // every month means the card has nothing to stand on.
      return {
        month, events, officialRead: official.state === 'available', providerRead: market !== null,
        // 休市标记那一路按读回来原样带上；`market` 为 null（这一路没读到）时不补值。
        ...(market?.dayNotesState === undefined ? {} : { dayNotesState: market.dayNotesState }),
        ...(market?.dayNotes === undefined ? {} : { dayNotes: market.dayNotes }),
        ...(market?.optionsExpiry === undefined ? {} : { optionsExpiry: market.optionsExpiry })
      }
    })).then(async pages => {
      if (!live) return
      // 没有任何一行时，「读不到」不许画成「没有」：只要**任何一路**没读到，就不能声称这一窗没有事件
      // ——没读到的那个源可能正有事件，说「没有」是替它编答案。两路都读到且都为空，才是真的空。
      // 有行时不降级：官方路读不到、市源有行是「缺了一半的读」，不是错误页。
      if (!pages.some(page => page.events.length > 0)
        && !(pages.every(page => page.officialRead) && pages.every(page => page.providerRead))) {
        throw new Error('calendar read incomplete')
      }
      // 只画「来源当前启用」的事件：停掉一条来源，它的事件立刻消失，其余照画；部分可用不整卡降级。
      // 配置读不到（`known: false`）时不过滤——不能用「不知道」当「都关了」。
      const enabled = await sourcesRead
      if (!live) return
      const events = pages.flatMap(page => page.events)
        .filter(event => !enabled.known || (event.sourceIds ?? []).some(id => enabled.on.includes(id)))
      /**
       * 日状态跟**读者所在的那个月**（`today`，按显示时区算），不跟 `asOf` 的 UTC 月。
       *
       * 上海 2026-01-01 04:00 时 UTC 还是 2025-12-31T20:00：`today` 已在 1 月，按 UTC 月取就会拿到
       * 12 月那份标记——元旦的休市主句在卡片上直接不出现。三态与标记取**同一页**，不各取一份：
       * 读者关过源（`disabled`）与那天有没有标记必须是同一次读的属性。
       *
       * 那个月没读到 → `undefined`（「这条写入路径没带上」）：不补默认态，也不拿邻月的标记顶上。
       */
      const dayNotesMonth = today.slice(0, 7)
      const dayNotesRead = pages.find(page => page.month === dayNotesMonth)
      setDayNotesState(dayNotesRead?.dayNotesState)
      setDayNotes(dayNotesRead?.dayNotes)
      // 到期规模仍按查询窗的 UTC 月取（卡片按行的 UTC 日匹配，这一处不动）。
      setOptionsExpiry(pages.find(page => page.month === asOf.slice(0, 7))?.optionsExpiry)
      const projection = projectUpcomingCalendarCard(events, asOf)
      setSnapshot({ projection, stale: false })
      setState('ready')
      if (!readReaction) return
      // 每个「已公布且有确切时刻」的行读一次（同一分钟共用一个窗口），读回来贴到对应时刻上。
      const anchors = reactionAnchors(projection.today)
      const reactions = new Map<string, CalendarCardReaction>()
      await Promise.all(anchors.map(async instant => {
        const reaction = await readReaction(instant).catch(() => undefined)
        if (reaction !== undefined) reactions.set(instant, reaction)
      }))
      if (live && reactions.size > 0) setSnapshot(current => current ? { ...current, projection: attachReactions(current.projection, reactions) } : current)
    }).catch(() => {
      if (!live) return
      // A failed refresh with rows on screen keeps them and marks them as the last readings; only a
      // card with nothing to show falls to the error state.
      setSnapshot(current => current ? { ...current, stale: true } : current)
      setState(current => current === 'ready' ? 'ready' : 'error')
    })
    userRetry.current = false
    return () => { live = false }
  }, [asOf, today, locale, attempt, readReaction, revision])
  return {
    projection: snapshot?.projection ?? emptyProjection,
    state,
    sourcesState,
    calendarExtras: {
      today,
      ...(dayNotes === undefined ? {} : { dayNotes }),
      ...(dayNotesState === undefined ? {} : { dayNotesState }),
      ...(optionsExpiry === undefined ? {} : { optionsExpiry })
    },
    stale: snapshot?.stale ?? false,
    reload: () => { userRetry.current = true; setAttempt(value => value + 1) }
  }
}
