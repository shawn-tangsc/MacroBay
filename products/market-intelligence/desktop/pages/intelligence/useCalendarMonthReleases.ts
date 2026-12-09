import type { MarketCalendarDayNotesState, MarketCalendarMonthRead } from './readMarketCalendarMonth'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { MarketCalendarDayNote, MarketCalendarEvent, MarketCalendarOptionsExpiry, MarketCalendarSource } from '../../../contracts/macro/marketCalendarQueryContracts'
import { isMarketCalendarEventSource, isMarketCalendarValueSources, isMarketCalendarWebBackfill, marketCalendarPublicPolicy } from '../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 抽屉里那一个月的事件：**走宿主已有的那一次日历读**（`readCalendarMonth`，按月 + `asOf`）。
 *
 * 不新建客户端、不新开 IPC：抽屉的迷你日历和右列当日列表是同一份数据的两种画法，
 * 各读一次会出现「格子里有点、右列没有」。
 */
export type CalendarMonthReleases = Readonly<{
  state: 'idle' | 'loading' | 'ready' | 'unavailable'
  events: readonly MarketCalendarEvent[]
  /** 这一路的来源状态（`lastBatchAt` / `collectorSilent` 在这里）；没读到就是空数组。 */
  sources: readonly MarketCalendarSource[]
  /**
   * 这份 `events` 是**哪一个月**读回来的（`YYYY-MM`）。
   *
   * 没有它，调用方分不清「这个月的读数已到」和「换了月、新读数还没回来，手上是上个月那一份」：
   * `month` 是当下要读的月，它一变 state 还是上一次的 `ready`。按事件定位的入口（「在日历中打开」）
   * 正是踩这个空档——拿上个月的结果去找这个月的事件，找不到就当没有。
   */
  readMonth?: string
  /**
   * 休市标记这次读的三态（与 `events` 同一次读）。`disabled` = 读者自己关了那个源，
   * 抽屉据此在标题行说一句「休市标记已关闭」；缺省＝这次读没带这个字段，一个字都不多说。
   */
  dayNotesState?: MarketCalendarDayNotesState
  /** 当月的日状态标记（与 `events` 同一次读）：按天那条从这里取，不看事件条数。 */
  dayNotes?: readonly MarketCalendarDayNote[]
  /** 期权月度到期的规模（同一次读）：四态原样带出，抽屉只读不判。 */
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  /** 只有**手动刷新**才置位：换月也在读，但那时不该把整格换成转圈。 */
  refreshing: boolean
  reload: () => void
  /**
   * 按**当前时刻**（新的快照）重读这个月，读者存完人工值之后用。
   *
   * 为什么不复用 `reload`：那是「手动刷新」，会置 `refreshing` 让工具栏转圈；存完值的重读是
   * 后台补齐，读者刚才那颗铅笔还在等着回焦，不该再插一个转圈。为什么必须换时刻：拿旧快照重发，
   * 服务端算出来的还是存之前的生效值。
   */
  refresh: () => void
}>

export function useCalendarMonthReleases(input: Readonly<{
  enabled: boolean
  month: string
  /**
   * 读快照：与「今天」用同一个时刻，否则格子里的「已发布/待发布」会和日期对不上。
   *
   * **它必须是稳定值。** 传一个每次渲染都重新取的「现在」会让这个 effect 每次都跑——
   * 读操作因此无限重读（真机上反复打接口、界面忽明忽暗）。调用方在挂载时取一次或按分钟节流。
   */
  asOf?: string
  /** 换语言要重读，否则格子里停在旧语言的名字上。 */
  locale?: string
  /**
   * `options.retry` 只由读者的「重试」带上来（Chief 2026-12-10）：失败后**不许自动重试**，
   * 但读者本人按下的重试要立刻真读一次——把这条意图传给读口，别让失败窗口把它也挡了。
   */
  readCalendarMonth?: (month: string, asOf: string, options?: { retry?: boolean }) => Promise<MarketCalendarMonthRead | null>
}>): CalendarMonthReleases {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle')
  const [events, setEvents] = useState<readonly MarketCalendarEvent[]>([])
  /** 这一路的来源状态（与事件同一次读）。空数组＝这一次没有来源状态，不是「都停了」。 */
  const [sources, setSources] = useState<readonly MarketCalendarSource[]>([])
  const [readMonth, setReadMonth] = useState<string | undefined>(undefined)
  const [dayNotesState, setDayNotesState] = useState<MarketCalendarDayNotesState | undefined>(undefined)
  const [dayNotes, setDayNotes] = useState<readonly MarketCalendarDayNote[] | undefined>(undefined)
  const [optionsExpiry, setOptionsExpiry] = useState<readonly MarketCalendarOptionsExpiry[] | undefined>(undefined)
  const [refreshing, setRefreshing] = useState(false)
  const [tick, setTick] = useState(0)
  /**
   * 重读用的**新快照时刻**（存完人工值后才会有）：`asOf` 是既有那次读的时刻，拿它重发只会再拿回
   * 同一份生效值。它**只与宿主那份取较新**，不覆盖：宿主哪天换成每次渲染往前走的时钟，这里要是
   * 把它钉住，工具栏刷新拿回的就是存值那一刻的旧快照（界面设计 2026-11-28 签字时留的隐患）。
   * 为什么不「读完清掉」：清了 effect 会拿**更旧**的 `input.asOf` 再读一次，界面先退回旧快照再被
   * 下一次重读顶回来——两次来回，读者看得见。
   */
  const [refreshAsOf, setRefreshAsOf] = useState<string | undefined>(undefined)
  /**
   * 这个月**已经有内容**（成功读过一次）。重读开始时靠它决定要不要把正文换成等待态：
   * 同一个月就留着，新值到了再换（stale-while-revalidate）；换月或第一次读才显示等待。
   */
  const contentMonth = useRef<string | undefined>(undefined)
  // 读入口放进 ref：宿主每次渲染都可能传新函数，进依赖会让同一份快照被反复读。
  const reader = useRef(input.readCalendarMonth)
  reader.current = input.readCalendarMonth
  const { enabled, month, locale } = input
  const asOf = newerInstant(refreshAsOf, input.asOf)
  /** 这一次重读是不是读者按的「重试」（越过失败窗口）。 */
  const userRetry = useRef(false)
  const reload = useCallback(() => { userRetry.current = true; setRefreshing(true); setTick(value => value + 1) }, [])
  const refresh = useCallback(() => { setRefreshAsOf(new Date().toISOString()) }, [])

  useEffect(() => {
    const read = reader.current
    if (!enabled || !read || !asOf) {
      setState('idle')
      setEvents([])
      setSources([])
      setReadMonth(undefined)
      contentMonth.current = undefined
      setDayNotesState(undefined)
      setDayNotes(undefined)
      setOptionsExpiry(undefined)
      setRefreshing(false)
      return undefined
    }
    let current = true
    /**
     * 已有内容（同一个月）就**留着**，新值到了再换。重读时把正文换成等待态会卸载整块：画面闪一下，
     * 键盘读者刚回车落回铅笔的焦点也跟着掉回文档开头——等于根本没回焦（日历页 `1cc63cd12` 同一语义）。
     */
    setState((state) => (state === 'ready' && contentMonth.current === month ? state : 'loading'))
    /**
     * **换月先把上一块的正文放掉**（用户 2026-11-30 日志实证：同一个月连打两次、1067 → 287，
     * 1067 正是 11 月整月条数）。同一个月重读要留正文（否则闪一下、焦点掉回文档开头），
     * 换月不同：留着等于让 12 月的格子在数据回来前先画 11 月那批。只清事件与「这页属于哪个月」，
     * 不动来源状态与休市标记——那两块说的是「源还健康吗」，与月份无关。
     */
    if (contentMonth.current !== month) { setEvents([]); setReadMonth(undefined) }
    const retry = userRetry.current
    userRetry.current = false
    void read(month, asOf, retry ? { retry: true } : undefined)
      .then((page) => {
        if (!current) return
        // 只有这一页真的回来了才记住它属于哪个月：先记下、再交结果，调用方拿到的永远自洽。
        setReadMonth(month)
        contentMonth.current = month
        if (page === null) { contentMonth.current = undefined; setState('unavailable'); setEvents([]); setSources([]); setDayNotesState(undefined); setDayNotes(undefined); setOptionsExpiry(undefined); return }
        setState('ready')
        setEvents(page.events.flatMap(marketEventOf))
        // 三态跟事件同一次读回来：它说明的是「日历还标不标休市」，不是「这个月有没有休市」。
        setDayNotesState(page.dayNotesState)
        setDayNotes(page.dayNotes)
        setOptionsExpiry(page.optionsExpiry)
        // 来源状态与事件同一次读回来：抽屉靠它把「这条源已停止出数」写出来。
        setSources(page.sources)
      })
      .catch(() => { if (current) { setReadMonth(month); contentMonth.current = undefined; setState('unavailable'); setEvents([]); setDayNotesState(undefined); setDayNotes(undefined); setOptionsExpiry(undefined) } })
      .finally(() => { if (current) setRefreshing(false) })
    return () => { current = false }
  }, [enabled, month, asOf, locale, tick])

  return { state, events, sources, readMonth, dayNotesState, dayNotes, optionsExpiry, refreshing, reload, refresh }
}

/**
 * 两个快照时刻里**较新**的那一个（`YYYY-MM-DDTHH:mm:ss.sssZ` 都是 UTC，按毫秒比）。
 *
 * 缺一个就用另一个；两个都解析不出来时保留 `left`——它是重读自己记下的那一刻，不会比既有读更旧。
 */
function newerInstant(left: string | undefined, right: string | undefined): string | undefined {
  if (left === undefined) return right
  if (right === undefined) return left
  return Date.parse(right) > Date.parse(left) ? right : left
}

/**
 * 一条线上事件：只认结构，不按名字猜。
 *
 * 宿主那一路（`readMarketCalendarMonth`）已经把整页校验过一遍；这里仍逐字段确认，
 * 是因为这个入参在宿主那头是 `unknown[]`——一条残行混进格子里，就是一条编出来的日程。
 */
/**
 * 一行宿主记录 → 事件。导出只为一件事：**证明 `coverage` 是透传的**（用例在 `useCalendarMonthReleases.test.ts`）。
 */
export function marketEventOf(entry: unknown): readonly MarketCalendarEvent[] {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
  const record = entry as Record<string, unknown>
  const eventKey = typeof record.eventKey === 'string' ? record.eventKey : ''
  const title = typeof record.title === 'string' ? record.title : ''
  const scheduledAt = typeof record.scheduledAt === 'string' ? record.scheduledAt : ''
  if (!eventKey || !title || !Number.isFinite(Date.parse(scheduledAt))) return []
  if (!(marketCalendarPublicPolicy.kinds as readonly unknown[]).includes(record.eventType)) return []
  /**
   * **`importance` 是可选键**（契约 `isMarketCalendarEvent` 把它列在可选里），这里比契约更严就等于
   * 悄悄丢行：2026-11-30 那批规则日程（四巫日、季度调整）写库时不带重要性，结果整行被丢掉，
   * 月格里那几天连数字都没有。缺的照常放行、界面按「未提供」显示；只有**认不出的非空值**才不收。
   */
  if (record.importance !== undefined && record.importance !== null
    && !(marketCalendarPublicPolicy.importance as readonly unknown[]).includes(record.importance)) return []
  // **来源闭集只在契约里**（`isMarketCalendarEventSource`）：这里手写一份 `'Narwhal' | '0xRouter'`，
  // 加一个来源（交易场所 `deribit-options`）就把事件挡在界面外——2026-11-27 到期那条就是这样丢的：
  // 页里有、这里被丢。认不出的来源照旧整行不收，那是「没有真值」，不是「随便一个字符串都行」。
  if (!isMarketCalendarEventSource(record.source)) return []
  // 覆盖口径只认这两档；不认识就别把这一行抬进来——**缺省不是「未核验」**，那会把官方行标错。
  if (!(marketCalendarPublicPolicy.coverage as readonly unknown[]).includes(record.coverage)) return []
  const value = (input: unknown): MarketCalendarEvent['consensus'] =>
    input !== null && typeof input === 'object' && typeof (input as { displayValue?: unknown }).displayValue === 'string'
      ? { displayValue: (input as { displayValue: string }).displayValue }
      : null
  return [{
    eventKey,
    title,
    countryCode: typeof record.countryCode === 'string' ? record.countryCode : null,
    ...(typeof record.countryName === 'string' ? { countryName: record.countryName } : {}),
    ...(typeof record.observationKey === 'string' ? { observationKey: record.observationKey } : {}),
    ...(typeof record.eventNameKey === 'string' ? { eventNameKey: record.eventNameKey } : {}),
    ...(typeof record.seriesId === 'string' ? { seriesId: record.seriesId } : {}),
    ...(Array.isArray(record.measureKeys)
      ? { measureKeys: record.measureKeys.filter((key): key is string => typeof key === 'string') }
      : {}),
    eventType: record.eventType as MarketCalendarEvent['eventType'],
    ...(typeof record.importance === 'string'
      ? { importance: record.importance as MarketCalendarEvent['importance'] } : {}),
    scheduledAt,
    /* **时间精度必须透传**（Chief 2026-12-01）：`time_precision='date'` 的事件（四巫日、黑五、
       只公布日期的决议）按它自己的日历日归日、不随时区换算。这一层把它丢掉，界面就只剩
       「00:00Z 那个时刻」，美东读者会看到结构日从 12-18 掉到 12-17——格子和当日列表各掉各的。
       形状只由契约判（`isMarketCalendarEvent` 把 `timePrecision` 列在可选里）。 */
    ...(record.timePrecision === 'minute' || record.timePrecision === 'date'
      ? { timePrecision: record.timePrecision } : {}),
    consensus: value(record.consensus),
    providerPrevious: value(record.providerPrevious),
    providerActual: value(record.providerActual),
    source: record.source,
    sourceObservedAt: typeof record.sourceObservedAt === 'string' ? record.sourceObservedAt : '',
    /* `coverage` **透传**宿主读回来的那一份，不再在这里另推一遍：
       同一份数据两处各贴一个标签，迟早出现「同一条事件两个状态」。
       服务端适配器已经是官方行 `available`、数据商行 `observed-unverified`，这里照抄。 */
    coverage: record.coverage as MarketCalendarEvent['coverage'],
    /* 值身份第三段（`periodKey`）与「这个数是谁给的」都要跟着走：少了前者这一行没有身份，连铅笔都
       不画；少了后者行尾的「· 人工」永远不出现——读者存完值回来一看还是源里的数（2026-11-28）。
       形状只由契约那一处判（`isMarketCalendarValueSources`），这里不写第二份闭集。 */
    ...(typeof record.periodKey === 'string' ? { periodKey: record.periodKey } : {}),
    ...(isMarketCalendarValueSources(record.valueSources) ? { valueSources: record.valueSources } : {}),
    /* **网上回补的来源也要跟着走**（用户 2026-12-07）：少了这一段，读者在行上看到的是网上找来的数，
       却没有任何标记说它不是官方口径——那正是这条功能要避免的。形状只由契约那一处判。 */
    ...(isMarketCalendarWebBackfill(record.webBackfill) ? { webBackfill: record.webBackfill } : {}),
    // 被合并进来的源标题（用户 2026-12-09）：少了这一跳，详情里就看不到源原文标题。
    ...(typeof record.sourceTitle === 'string' && record.sourceTitle.trim() !== ''
      ? { sourceTitle: record.sourceTitle } : {})
  }]
}
