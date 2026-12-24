import {
  CALENDAR_REMINDER_LEAD_MINUTES,
  type CalendarReminderImportance,
  type CalendarReminderSettings
} from '../contracts/calendarEventReminder'
import { isDecisionEventMetricKey } from './marketCalendarTierVisibility'
import { measureNameByMeasure } from './marketCalendarCodeNames'

/**
 * **发布前播报**（用户 2026-12-03 定稿）：四档时点、按对象逐条、只播不解读。
 *
 * 与旧「开始前提醒」的区别只有三条，但每条都是口径：
 * 1. **四档**：发布前 24 小时 / 2 小时 / 1 小时 / 10 分钟各一条（不再读读者那个单一提前档）；
 * 2. **同一批合成一条**（用户 2026-12-04 改）：同一发布时刻的几个对象（平均时薪年率/月率/周工时
 *    这类）放进**一条**推送，逐行列出；「还有多久」只写一次；
 * 3. **只播报**：正文只有「对象名（＋国家）· 发布时刻 · 还有多久」，不带关注点、不带预期/前值、
 *    不调模型。
 *
 * 范围是「一级 / 二级 / 高重要性」三者之一，**与有没有指标码无关**：央行活动与无码事件按
 * `importance` 判。四档都过线但没播（应用没开、错过窗口）时**不补**，只记具名原因。
 */
export const CALENDAR_BROADCAST_OFFSET_MINUTES = Object.freeze([1440, 120, 60, 10] as const)

/**
 * 「其余全量」只播一次的那一档：在范围内的对象走四档，其余**一律一小时前说一次**。
 *
 * 分两档是为了量级（全量都上四档＝一天上百条），不是为了筛对象：低重要性、未分级、无码事件
 * **照样播**，只是不重复四次。要改这个时点只改这一个数。
 */
export const CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES = 60 as const

export type CalendarBroadcastOffsetMinutes = (typeof CALENDAR_BROADCAST_OFFSET_MINUTES)[number]

/**
 * 每一档的有效命中窗：扫描周期（5 分钟）加一分钟容差。
 *
 * 为什么必须有窗、而不是「到点之后一直算命中」：那会把错过的档位在下一拍补发（用户明确「错过不补」），
 * 也会让 24 小时档一直命到 2 小时档。窗宽＝扫描周期：同一档最多连着命中两拍，而两拍的键**完全相同**，
 * 平台按键合并 → 读者只收到一条；真漏了一拍则记 `missed-window`，不补。
 */
export const CALENDAR_BROADCAST_WINDOW_MS = 5 * 60_000

/**
 * **单档（一小时前那一次）的命中窗放宽到 15 分钟**（Chief 2026-12-09）：
 * 单档只有一次机会，5 分钟的窗遇到应用那一刻不在运行就整档没有行、页面上和「没发生」一样。
 * 四档不变（5 分钟）——四档有四次机会，放宽会让相邻两档重叠。
 */
export const CALENDAR_BROADCAST_SINGLE_WINDOW_MS = 15 * 60_000

export type CalendarBroadcastEvent = Readonly<{
  /** 稳定身份（`observationKey ?? eventKey`）：去重键用它，不用每批都变的 `eventKey`。 */
  eventKey: string
  title: string
  /** 国家显示名（中文「美国」）；没有就不带这一节。 */
  countryName?: string
  /** 国家码（`US`/`CA`）：**分组要用它**——同一时刻的不同国家是两场发布，不许并成一批。 */
  countryCode?: string
  /**
   * 这条是什么（用户 2026-12-04：播报里读者分不出指标、活动、事件）。
   * 取事件的 `eventType`，与日历页那三档同一份闭集；没有就不写这一节。
   */
  category?: 'economic-indicator' | 'central-bank-activity' | 'financial-event'
  scheduledAt?: string
  /** 源/表给的档位；缺省＝未分级，只有 `importance` 判高时才播。 */
  importance?: CalendarReminderImportance
  /** 期次（`2026-11`）与机构预期展示串：播报行要写「2026-11 期」「预期 3.7%」，各自一条事实。 */
  periodKey?: string
  consensus?: string
  /** 指标分级：1 一级、2 二级；没有指标码的央行活动与事件没有这个字段。 */
  tier?: 1 | 2
  /**
   * 对象的指标/事件码（`eventNameKey`）：播报档位要用它判「是不是决议类」——
   * 决议类（FOMC 声明、议息、政策利率决议）没有分级也没有 `importance`，但要四档
   * （用户 2026-12-09 拍板：只认决议类，发布会不并入）。码本身不上屏。
   */
  metricKey?: string
  /**
   * 时间精度。**日期型（`date`）没有时刻，不播**（用户 2026-12-09）：那一行的 `scheduledAt`
   * 是为了排序/归日补的 00:00Z，拿它当锚就会在凌晨三点说「还有 24 小时」——编了一个发布时刻。
   * 决议类里真正有时刻的是政策声明那条，由它承担四档。
   */
  timePrecision?: 'minute' | 'date'
  /**
   * 官网页地址（**只从码表的 `officialSource` 取**，`verified` 才有）。
   * 待核 / 无指标码一律不带：宁可没有链接，也不拿机构主页顶。
   */
  officialUrl?: string
  /**
   * 官网的**三态**（用户 2026-12-04：播报里每条都要看得到官网）。
   *
   * 与 `officialUrl` 并存而不是替代：`officialUrl` 是「恰好一场且可点」那个动作要的，
   * 这里要的是**逐条**表达——有官网（机构名 + 网址）、有码待核（写「官网待核」）、
   * 没有指标码（这一节整段不出现）。三态来自 `officialSourceStateFor`，不另建映射。
   */
  official?: Readonly<{ kind: 'verified'; agency: string; url: string }> | Readonly<{ kind: 'pending' }>
  instantKind: 'start' | 'settle'
  /**
   * **这一场的实际值是否已经落库**（2026-12-15）：只用于「值晚到之后再看一眼解读」那一下，
   * 不参与播报正文、不写记录、也不上屏。
   *
   * 与解读候选的判据是**同一个事实**（`providerActual` 的展示串非空）：这边只搬布尔，
   * 不在播报侧重新判一次「算不算有值」。没有这个字段（老装配）＝不知道，按「还没到」处理，
   * 不会替读者编一个「值已到」。
   */
  actualLanded?: boolean
  /**
   * 标准事件的稳定 UUID（`MarketCalendarEvent.eventKey`）：只给「发布到点 → 自动解读」用，
   * 让解读直接按这一场取事实，不再二次按整月候选扫描（PCE 13:43 候选 0 的根因路径）。
   * 不参与播报正文、不落播报记录、不上屏。
   */
  interpretationEventKey?: string
}>

export type CalendarBroadcastItem = Readonly<{
  eventKey: string
  /** `名字 · 国家`（没有国家就只有名字）——与自动/手动共用同一个拼法。手机那一行用它。 */
  title: string
  /**
   * **纯指标名**（不带国家）：殿上那一行的 `object` 只放它（用户 2026-12-11）。
   * 与 `title` 分开存：国家是这一批的属性（`countryCode`），不是对象名的一部分。
   */
  objectName?: string
  /**
   * **测度词**（`年率` / `月率` …）：同一场发布里两个测度常常是同一个名字
   * （PPI 年率与月率都显示成「批发物价指数」），殿上对象格就会拼出「X + X」。
   * 词取自 `measureNameByMeasure`（唯一那份闭集），这里只搬不另写。
   */
  measure?: string
  /** 类型词（经济指标 / 央行活动 / 金融事件）：每行都要写，位置与手动播报一致。 */
  category?: 'economic-indicator' | 'central-bank-activity' | 'financial-event'
  /**
   * 期次与机构预期（2026-12-11）：殿上那一行的 `{period}` 与摘要「预期 X · 待公布」只能从这里来，
   * 不许按「现在」另取一次（取错期次的预期比留空更难发现）。
   */
  periodKey?: string
  consensus?: string
  /** 官网三态：自动播报每一行也要带它（与手动播报共用同一个拼行函数）。 */
  official?: Readonly<{ kind: 'verified'; agency: string; url: string }> | Readonly<{ kind: 'pending' }>
  /**
   * 这一条发布已出稿的解读正文，**按语言各取各的**（用户 2026-12-11）：某语言没有 ready 行就缺那一段，
   * 另一语言照常出，绝不拿另一种语言的正文顶替，也不用空串冒充。
   */
  interpretationText?: CalendarBroadcastInterpretationText
}>

export type CalendarBroadcastCandidate = Readonly<{
  /** 这一批的国家码（没有就不带）；与 `scheduledAt` 一起界定「同一场发布」。 */
  countryCode?: string
  /** 同一批的锚：这一批发布的时刻（同一场发布的对象都落在这一个时刻上）。 */
  scheduledAt: string
  offsetMinutes: CalendarBroadcastOffsetMinutes
  /** 实际剩余分钟（向上取整、最小 1）：正文里的「还有多久」用它，不写档位。 */
  remainingMinutes: number
  /** 这一批里逐行列出的对象（用户 2026-12-04：同一批合成一条文本，不再一对象一条）。 */
  items: readonly CalendarBroadcastItem[]
  /** `calendar-broadcast:{scheduledAt}:{offsetMinutes}`——同一批同一档只播一次。 */
  dedupeKey: string
}>

export type CalendarBroadcastSkipReason =
  | 'reminder-disabled'
  | 'missing-schedule'
  | 'already-started'
  | 'not-broadcastable'
  | 'settlement-instant'
  | 'missed-window'
  /** 日期型事件：源没给时刻，没有可播的锚点（不是「没发生」，也不补一个时刻）。 */
  | 'date-only'
  | 'settings-unreadable'
  /** 日历这一批读不到（不是「没有」）：不发并记具名原因。 */
  | 'calendar-unreadable'
  /**
   * 提交了但**手机那一跳没成**（用户 2026-12-06：殿上「已发布」、手机没收到）。
   * 这一档不写播报记录行——那一行只代表真发到手机了；原因在日志里。
   */
  | 'not-delivered'

/** 单档窗口已过、这一档再也不会发的那一条：交给作业落一行 `skipped`（原因 `missed-window`）。 */
export type CalendarBroadcastMissedWindow = Readonly<{
  dedupeKey: string
  scheduledAt: string
  countryCode?: string
  offsetMinutes: number
  items: readonly CalendarBroadcastItem[]
}>

export type CalendarBroadcastSelection = Readonly<{
  candidates: readonly CalendarBroadcastCandidate[]
  skipped: Readonly<Partial<Record<CalendarBroadcastSkipReason, number>>>
  /** 单档错过的那几条（四档错过只计数，不逐条落行——那是四次机会里的一次）。 */
  missed: readonly CalendarBroadcastMissedWindow[]
}>

/** 同一对象同一档只播一次：键里带档位，四档因此是四条互不相同的键。 */
export function calendarBroadcastDedupeKey(input: Readonly<{
  scheduledAt: string
  offsetMinutes: CalendarBroadcastOffsetMinutes
  countryCode?: string
}>): string {
  return `calendar-broadcast:${input.countryCode ?? 'xx'}:${input.scheduledAt}:${input.offsetMinutes}`
}

/** 实际剩余分钟：向上取整、最小 1——不写「0 分钟后」，那等于说已经发生了。 */
export function calendarBroadcastRemainingMinutes(scheduledAtMs: number, nowMs: number): number {
  return Math.max(1, Math.ceil((scheduledAtMs - nowMs) / 60_000))
}

/**
 * 走**四档**的对象：一级 / 二级 / 高重要性，三者之一。
 *
 * **不看有没有指标码**（用户 2026-12-03）：FOMC 决议、主席讲话、无码的高重要性事件都算。
 */
export function isCalendarBroadcastable(
  event: Pick<CalendarBroadcastEvent, 'tier' | 'importance' | 'metricKey'>
): boolean {
  if (event.tier === 1 || event.tier === 2 || event.importance === 'high') return true
  /**
   * **决议类没有分级也要四档**（用户 2026-12-09 拍板，Chief 定「只认决议类」）：FOMC 声明、
   * 议息、政策利率决议在库里 `importance` 是空的、也没有指标码分级，按旧判据只配一小时前一次。
   * 判据复用 `isDecisionEventMetricKey`（含三条事件码与 `US.FOMC.<日期>` 码形），
   * **不另写第二份清单**；发布会不并入（同一场决议只提醒一次，问答半场再播是噪音）。
   */
  return event.metricKey !== undefined && isDecisionEventMetricKey(event.metricKey)
}

/**
 * 一条对象该在哪些档位播（用户 2026-12-03 23:4x 最终口径）：
 * **四档**给一级/二级/高重要性；**其余全量只播一次**（`CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES`）。
 *
 * 两档是节奏，不是筛对象——所以这个函数**永不为空**：日历页上有的行，都播。
 */
export function broadcastOffsetsFor(
  event: Pick<CalendarBroadcastEvent, 'tier' | 'importance' | 'metricKey'>
): readonly number[] {
  return isCalendarBroadcastable(event) ? CALENDAR_BROADCAST_OFFSET_MINUTES : [CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES]
}

/**
 * 一批事件 → 播报里的对象行（**唯一一处**）：同一批里同名对象只列一行，名字先过 `displayNameOf`
 * （名表没认出来时适配器会退回码本身，而码不许上屏）。
 *
 * 自动播报与「复盘区再试一次」共用它：两处各拼一遍，迟早一处带官网、一处不带。
 */
/**
 * 播报里解读正文的长度上限（**唯一一处**）：超长留前 N 字 + `…`，自动与手动都读它。
 */
export const calendarBroadcastInterpretationMaxChars = 120 as const

/** 播报里的解读正文：两种语言各自可有可无（缺了就是不出现这一段）。 */
export type CalendarBroadcastInterpretationText = Readonly<{
  'zh-CN'?: string
  'en-US'?: string
}>

export type CalendarBroadcastLanguage = 'zh-CN' | 'en-US'

export function calendarBroadcastItemsOf(
  group: readonly CalendarBroadcastEvent[],
  /** 按（事件键, 语言）取已出稿的正文；没注入或取不到就不带这一语言那一段。 */
  interpretationTextOf?: (eventKey: string, language: CalendarBroadcastLanguage) => string | undefined
): readonly CalendarBroadcastItem[] {
  const items: CalendarBroadcastItem[] = []
  const seen = new Set<string>()
  /** 两语各查一次；空串不是正文（没出稿就是没有），不给这一段。 */
  const readInterpretation = (eventKey: string): CalendarBroadcastInterpretationText | undefined => {
    const zh = interpretationTextOf?.(eventKey, 'zh-CN')?.trim()
    const en = interpretationTextOf?.(eventKey, 'en-US')?.trim()
    const text: { 'zh-CN'?: string; 'en-US'?: string } = {}
    if (zh !== undefined && zh !== '') text['zh-CN'] = zh
    if (en !== undefined && en !== '') text['en-US'] = en
    return text['zh-CN'] === undefined && text['en-US'] === undefined ? undefined : text
  }
  for (const event of group) {
    if (seen.has(event.eventKey)) continue
    seen.add(event.eventKey)
    // 期次与机构预期随事件走：殿行只用这一份，不从别处另取。
    items.push({
      eventKey: event.eventKey,
      objectName: displayNameOf(event),
      ...(measureWordOf(event.metricKey) === undefined ? {} : { measure: measureWordOf(event.metricKey)! }),
      ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
      ...(event.consensus === undefined ? {} : { consensus: event.consensus }),
      title: event.countryName === undefined
        ? displayNameOf(event) : `${displayNameOf(event)} · ${event.countryName}`,
      ...(event.official === undefined ? {} : { official: event.official }),
      ...(event.category === undefined ? {} : { category: event.category }),
      ...(readInterpretation(event.eventKey) === undefined
        ? {} : { interpretationText: readInterpretation(event.eventKey)! }),
      ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
      ...(event.consensus === undefined ? {} : { consensus: event.consensus })
    })
  }
  return items
}

export function selectCalendarReleaseBroadcasts(input: Readonly<{
  events: readonly CalendarBroadcastEvent[]
  settings: Pick<CalendarReminderSettings, 'enabled'>
  now: string
  /** 按（事件键, 语言）取已出稿的解读正文：到点自动播报与手动重发共用同一个读口。 */
  interpretationTextOf?: (eventKey: string, language: CalendarBroadcastLanguage) => string | undefined
}>): CalendarBroadcastSelection {
  const candidates: CalendarBroadcastCandidate[] = []
  const skipped: Partial<Record<CalendarBroadcastSkipReason, number>> = {}
  const skip = (reason: CalendarBroadcastSkipReason, count = 1): void => {
    skipped[reason] = (skipped[reason] ?? 0) + count
  }
  const missed: CalendarBroadcastMissedWindow[] = []
  if (!input.settings.enabled) {
    if (input.events.length > 0) skip('reminder-disabled', input.events.length)
    return { candidates, skipped, missed }
  }
  const nowMs = Date.parse(input.now)
  if (!Number.isFinite(nowMs)) return { candidates, skipped, missed }

  /**
   * 同一场发布的锚＝**国家 + 发布时刻**（用户 2026-12-04：加拿大就业与美国非农同在 21:30，
   * 却是两场发布，不许并成一批）。分批判据只此一处。
   */
  const byRelease = new Map<string, CalendarBroadcastEvent[]>()
  for (const event of input.events) {
    if (event.instantKind === 'settle') { skip('settlement-instant'); continue }
    if (event.timePrecision === 'date') { skip('date-only'); continue }
    if (event.scheduledAt === undefined || event.scheduledAt.trim() === '') { skip('missing-schedule'); continue }
    if (!Number.isFinite(Date.parse(event.scheduledAt))) { skip('missing-schedule'); continue }
    const key = `${event.countryCode ?? ''}|${event.scheduledAt}`
    const bucket = byRelease.get(key)
    if (bucket === undefined) byRelease.set(key, [event])
    else bucket.push(event)
  }

  for (const group of byRelease.values()) {
    const scheduledAt = group[0]!.scheduledAt!
    const countryCode = group[0]!.countryCode
    const scheduledMs = Date.parse(scheduledAt)
    if (scheduledMs <= nowMs) { skip('already-started', group.length); continue }
    /** 这一批里只要有一个走四档的对象，这批就按四档发；全是「其余全量」则一小时前一次。 */
    const offsets = group.some((event) => isCalendarBroadcastable(event))
      ? CALENDAR_BROADCAST_OFFSET_MINUTES
      : [CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES]
    const remainingMs = scheduledMs - nowMs
    // 同一批里同名对象只列一行（两个月的查询会各带回一次）——拼法只有 `calendarBroadcastItemsOf` 一处。
    const items = calendarBroadcastItemsOf(group, input.interpretationTextOf)
    /** 单档只有一次机会：窗放宽到 15 分钟；四档四次机会，仍 5 分钟（放大到 15 会让相邻档重叠）。 */
    const singleSlot = offsets.length === 1
    const windowMs = singleSlot ? CALENDAR_BROADCAST_SINGLE_WINDOW_MS : CALENDAR_BROADCAST_WINDOW_MS
    for (const offsetMinutes of offsets as readonly (typeof CALENDAR_BROADCAST_OFFSET_MINUTES[number])[]) {
      const offsetMs = offsetMinutes * 60_000
      if (remainingMs > offsetMs) continue
      if (remainingMs <= offsetMs - windowMs) {
        skip('missed-window')
        // 单档错过了就**再也发不出来**：逐条记下来，作业据此落一行 `skipped`（不是空白）。
        // 发布已经过去（remaining <= 0）算「没赶上」，同样记——复核时「这一档错过了」比空白清楚。
        if (singleSlot) {
          missed.push(Object.freeze({
            dedupeKey: calendarBroadcastDedupeKey({ scheduledAt, offsetMinutes, ...(countryCode === undefined ? {} : { countryCode }) }),
            scheduledAt, ...(countryCode === undefined ? {} : { countryCode }), offsetMinutes,
            items: Object.freeze(items)
          }))
        }
        continue
      }
      candidates.push({
        ...(countryCode === undefined ? {} : { countryCode }),
        scheduledAt,
        offsetMinutes,
        remainingMinutes: calendarBroadcastRemainingMinutes(scheduledMs, nowMs),
        items,
        dedupeKey: calendarBroadcastDedupeKey({ scheduledAt, offsetMinutes, ...(countryCode === undefined ? {} : { countryCode }) })
      })
    }
  }
  return { candidates, skipped, missed }
}

/** 四档只在这里写一份，界面/文案要列档位时读它，不再各自抄一遍。 */
export function calendarBroadcastOffsetChoices(): readonly CalendarBroadcastOffsetMinutes[] {
  return CALENDAR_BROADCAST_OFFSET_MINUTES
}

/** 旧口径仍在用的常量（读者设置里的提前档），保留导出避免调用点断裂。 */
export const calendarLegacyReminderLeadMinutes = CALENDAR_REMINDER_LEAD_MINUTES

/**
 * 正文里显示的名字：**指标码不许上屏**（用户 2026-12-04 截图里 `CA.UNEMPLOYMENT.NONE.RATE`）。
 *
 * 名表没认出来时适配器会退回码本身——那对读者是一个内部标识，不是名字。这一处只做兜底：
 * 认不出来就写「这项发布的名字暂时读不到」（用户 2026-12-06：原来那句「未命名指标」看着像坏了）；
 * 码本身留给诊断（行上的 `eventKey`），不进正文。
 */
/**
 * 码的测度词（`年率` / `月率` / `季率` …）：**只取闭集表**，词表外就没有。
 * 码形是 `国家.族.季调.测度`，测度就是最后一段。
 */
export function measureWordOf(metricKey: string | undefined): string | undefined {
  if (metricKey === undefined) return undefined
  const parts = metricKey.split('.')
  const measure = parts[parts.length - 1]
  if (measure === undefined) return undefined
  return measureNameByMeasure[measure]?.zhShort
}

/**
 * 殿上对象格的**去重与测度标注**（用户 2026-12-14：截图里「批发物价指数 + 批发物价指数」）。
 *
 * 同一场发布的两个测度常常共用一个名字，直接并起来就是同一个名字写两遍。规矩：
 * - 名字相同 → 只留一条；
 * - 这些同名项测度不同 → 后面标出来（`批发物价指数（年率/月率）`）；
 * - 只有一个测度（或没有测度）→ 只写名字。
 *
 * 顺序按**第一次出现的顺序**，与发布顺序一致，不按字典序。
 */
export function objectNamesMergedOf(
  items: readonly Readonly<{ objectName?: string; title: string; measure?: string }>[]
): readonly string[] {
  const order: string[] = []
  const measuresByName = new Map<string, string[]>()
  for (const item of items) {
    const name = (item.objectName ?? item.title).trim()
    if (name === '') continue
    const measures = measuresByName.get(name)
    if (measures === undefined) {
      measuresByName.set(name, [])
      order.push(name)
    }
    const measure = item.measure?.trim()
    const bucket = measuresByName.get(name)!
    if (measure !== undefined && measure !== '' && !bucket.includes(measure)) bucket.push(measure)
  }
  return order.map((name) => {
    const measures = measuresByName.get(name) ?? []
    return measures.length > 1 ? `${name}（${measures.join('/')}）` : name
  })
}

export function displayNameOf(event: Pick<CalendarBroadcastEvent, 'title' | 'eventKey'>): string {
  const title = event.title.trim()
  const looksLikeCode = /^[A-Z]{2}\.[A-Z0-9_]+(?:\.[A-Z0-9_]+)*$/u.test(title)
  // 码本身、空串、身份键都不许当名字念给读者；但也不许写「未命名指标」这种空壳词
  // （用户 2026-12-06：看到这四个字只会觉得坏了）。写一句**说得清状态**的话。
  if (title === '' || looksLikeCode || title === event.eventKey) return '这项发布的名字暂时读不到'
  return title
}
