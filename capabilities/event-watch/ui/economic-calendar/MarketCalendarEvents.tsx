import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellTimeZoneLabel } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MarketCalendarEvent, MarketCalendarSource } from '@capabilities/event-watch/browser'
import {
  assessMarketCalendarSurprise,
  toCalendarSurpriseView,
  type MarketCalendarSurpriseAssessment
} from '@capabilities/event-watch/browser'
import { formatReadableAnalysisValue } from '@capabilities/briefing/browser'
import type { EconomicCalendarText } from './economicCalendarText'
import { calendarEventExplanation } from './calendarEventExplanation'
import { calendarCountryLabel } from '../calendar/calendarCountryLabel'
import { calendarDisplayDate, calendarDisplayTime } from '../calendar/economicCalendarDayModel'
import { MarketCalendarSourceStatus } from './MarketCalendarSourceStatus'
import { MarketValueRows, type MarketValueWriteClient } from './MarketValueRows'
import { CalendarEventInterpretation, type CalendarInterpretationClient } from './CalendarEventInterpretation'
import { CalendarReleaseTimeRow } from './CalendarReleaseTimeRow'
import { CalendarBackfillQuery } from './CalendarBackfillQuery'
import { CalendarBackfillAllAction } from './CalendarBackfillAllAction'
import { useCalendarBackfill } from './useCalendarBackfill'
import { useCalendarText } from '../calendar/CalendarTextContext'
import { useCalendarClients } from './CalendarClientsContext'
import type { CalendarBackfillClientPort, CalendarReleaseTimeClientPort } from './calendarClientPorts'
import { EventSourceWritesBlocks, fieldConflicts } from './EventSourceWritesBlocks'
import { EventValueRevisions } from './EventValueRevisions'
import { useEventSourceWrites } from './useEventSourceWrites'
import { officialSourceStateFor } from '@capabilities/event-watch/browser'
import { officialSourceStateWithOverride } from '@capabilities/event-watch/browser'
import { releaseGroupOfMetricKey, releaseGroupPrimaryCode as releaseGroupPrimaryCodeOf } from '@capabilities/event-watch/browser'
import { MarketStructureDayBlock } from '../market-structure/MarketStructureDayBlock'
import { marketStructureImpactOf } from '../market-structure/marketStructureImpact'
import { OptionsExpiryDayBlock } from '../options-expiry/OptionsExpiryDayBlock'
import { optionsExpiryDayCopy } from '../options-expiry/optionsExpiryDayCopy'
import { optionsExpiryEntryForDay } from '../options-expiry/optionsExpiryForDay'
import { optionsExpiryEventKey } from '../calendar/optionsExpiryCopy'
import type { MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'

/**
 * 来源显示名：**feed id → 名字**，认不出用「未标来源」，都不是就退回旧的通用名。
 *
 * 顺序按定稿：`sourceFeedId`（行上的真值）优先，旧 `source` 兜底。绝不把 feed id 原串印给读者，
 * 也不把「不知道来源」写成「没有这条发布」。
 */
export function sourceLabel(text: { market: { source: string
  sourceByFeed?: Readonly<Record<string, string>>; sourceUnknown?: string } }, source: string): string {
  if (source === 'unspecified') return text.market.sourceUnknown ?? text.market.source
  return text.market.sourceByFeed?.[source] ?? text.market.source
}

/**
 * `expiryBlock` 是**期权到期那一块**的插槽（用户 2026-11-26：名义规模是详情里的东西，不放当日列表）。
 * 这一层不认识它的数据与文案类型——由调用方把整块节点交进来；事件详情是经济日历页与看板共用的
 * 同一份正文，所以不能在这里替某一页去取数。
 */
export function MarketCalendarInspector({ event, source, text, expiryBlock, optionsExpiry, valueClient, onValueChanged, releaseTimeClient, onReleaseTimeChanged, backfillClient, interpretationClient }: {
  event: MarketCalendarEvent; source?: MarketCalendarSource; text: EconomicCalendarText
  expiryBlock?: React.ReactNode
  /** 当月期权到期规模（详情走选中事件入口时由月读带进来）；到期事件据此自己算固定解读。 */
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  /** 人工填值的写入口。不传＝这一面不提供编辑（没有身份或没接线的面不该出现假控件）。 */
  valueClient?: MarketValueWriteClient
  /** 值改过了：上层重读这条事件（清除后的源值只有重读才知道，别处显示同一事实的也要跟着变）。 */
  onValueChanged?: () => void
  /**
   * 发布时刻的写入口（用户 2026-12-10：「这个发布时间要支持修改」）。
   *
   * 日期型的事件（12-09 的「议息会议」那种）在官方读口里没有行，抽屉打开的就是这一块来源正文；
   * 这一块原来只有一行静态时刻，读者找不到能改的地方。不传＝这一面不提供编辑。
   */
  releaseTimeClient?: CalendarReleaseTimeClientPort
  onReleaseTimeChanged?: () => void
  /**
   * 手动触发补采（用户 2026-12-10）：不传就用模块级客户端（与铅笔那条路同款），
   * 用例里传假客户端即可断言入队与三态。
   */
  backfillClient?: CalendarBackfillClientPort
  /**
   * AI 解读的读/写口（用户 2026-12-13：日历里点事件打开的就是**这一面**，抽屉那一面挂上还不够）。
   * 不传＝用产品客户端单例（与铅笔、查询同一条 IPC），这一面照样能读、能点生成；可替换只为用例注入。
   */
  interpretationClient?: CalendarInterpretationClient
}) {
  const timeZone = useShellTimeZone()
  const language = useShellLanguage()
  const timeZoneLabel = formatShellTimeZoneLabel(timeZone, language)
  const formatTime = useShellTimeFormat()
  const resolveKey = useCalendarText()
  const { macro } = useCalendarClients()
  /**
   * 手动补采的身份 = **值身份三段**（国家｜指标码｜期次）：队列与覆盖层都按它拼键。
   * 三段不全（讲话、未登记指标、没有期次）就没有入口——没有身份就没有键，猜一个就是造第二个身份。
   */
  const backfillIdentity = event.countryCode !== null && event.eventNameKey !== undefined && event.periodKey !== undefined
    ? { countryCode: event.countryCode, metricKey: event.eventNameKey, periodKey: event.periodKey }
    : undefined
  const backfill = useCalendarBackfill({
    ...(backfillIdentity === undefined ? {} : { identity: backfillIdentity }),
    ...(backfillClient === undefined ? {} : { client: backfillClient })
  })
  const backfillQueryOf = (item: 'release-time' | 'consensus' | 'official-source'): Readonly<{
    view?: import('./useCalendarBackfill').CalendarBackfillItemView; onSelect: () => void }> => ({
    ...(backfill.itemOf(item) === undefined ? {} : { view: backfill.itemOf(item)! }),
    onSelect: () => { void backfill.request([item]) }
  })
  const surprise = assessMarketCalendarSurprise(event.providerActual, event.consensus)
  // CalendarObservedDataTimePolicy: a paged read may advance a source past the observation the reader
  // selected, so the live source and the observation legitimately disagree. The observation is still
  // shown — with **its own** values and the time it belongs to — and the disagreement is reported by
  // the status line below rather than blanking the pane. The newer source's time is never attached to
  // the older reading: that is the rule this used to enforce by rendering nothing at all.
  const sourceAgrees = source !== undefined && source.eventType === event.eventType &&
    source.sourceObservedAt === event.sourceObservedAt
  /**
   * 「事件内容」那一段能说的两件事，都只从**这条记录自己的字段**取（用户 2026-11-13 #7）。
   *
   * 覆盖指标分三档，不许合并成一句话：
   * - 记录里带了 `measureKeys` → 列出来；
   * - 带了但是空数组 → 这条事件本来就不覆盖指标（讲话、会议），写「这条事件不覆盖指标」；
   * - 字段根本没带 → 源这一条没给，写「源未给出」。
   * 后两种是「没有」的两种来路，混成一句读者就分不清是源没给还是本来没有。
   */
  const measureKeys = event.measureKeys
  /**
   * **我们这边没有这两项，不等于源没给**（界面设计 2026-11-19）：`measure_keys_json` 只对部分来源写，
   * 真库里 5240 条观测行有 **5034 条这一列是空的**（0xrouter 根本不提供）。
   * 所以拿不到时写「未提供」——不能拿「源未给出」把我们的缺口说成源的问题。
   */
  const coverageText = measureKeys === undefined
    ? text.details.contentNotCaptured
    : measureKeys.length === 0
      ? text.details.contentCoverageNone
      : measureKeys.join(' · ')
  /** 事件标识：身份键优先，其次源自己的事件 id；两样都没有才写「源未给出」。 */
  const identityText = event.eventNameKey ?? event.seriesId ?? text.details.contentNotCaptured
  /**
   * 官网（用户 2026-11-19）：按**这一条的指标码**去码表取，与映射规则表「官网页」同一份数据、
   * 同一个解析函数（`officialSourceStateFor`）。三态不许混：
   * 有地址 → 机构 + 可点外链；有码待核 → 「待核」不可点；**没有码** → 明说没有对应指标码。
   * 没有码不是「待核」——待核是「有码还没核」，两者混了读者会以为我们欠他一个链接。
   *
   * 码从哪来：**身份键优先**（`eventNameKey`，一条发布对应的那个指标），没有再退到
   * 「覆盖指标」里的第一个码——一条事件覆盖多个指标时官网只能给一个，取第一个并说明它对应谁；
   * 两样都没有才是真的没有码。
   */
  const officialMetricKey = event.eventNameKey ?? event.measureKeys?.[0]
  /**
   * **会期行不再说「没有对应指标码，没有官网」**（用户 2026-12-09，Chief 批）：`US.FOMC.<日期>`
   * 是日期码形、码表里没有它；它属于「利率发布」组，官网按**组的主码**（政策声明 → 美联储货币政策页）
   * 解析。主码也查不到才退回「没有码」。事件标识仍写 `US.FOMC.<日期>`，覆盖指标照旧「未提供」。
   */
  const eventReleaseGroup = releaseGroupOfMetricKey(event.eventNameKey)
  const releaseGroupPrimaryCode = eventReleaseGroup === undefined ? undefined : releaseGroupPrimaryCodeOf(eventReleaseGroup)
  const official = (() => {
    // 码表 > 运行时补录 > pending（Chief 2026-12-10）：补录这一行由读口带上来。
    const direct = officialSourceStateWithOverride(officialMetricKey, event.officialSourceOverride)
    if (direct.kind !== 'none') return direct
    return releaseGroupPrimaryCode === undefined ? direct : officialSourceStateFor(releaseGroupPrimaryCode)
  })()
  /**
   * 层级那一行的一句话：子项给母名，母项给分项列表（`、` 连接）。
   * 需要的名字不齐时返回 `undefined`——**整行不显示**，比画一个「所属指标：源未给出」更少误导：
   * 这一行本来就是补充信息，没有就不占位。
   */
  const hierarchy = event.hierarchy
  const hierarchyText = hierarchy === undefined
    ? undefined
    : hierarchy.kind === 'child'
      ? hierarchy.parentName === undefined ? undefined
        : text.details.hierarchyOwned.replace('{name}', hierarchy.parentName)
      : hierarchy.childNames === undefined || hierarchy.childNames.length === 0 ? undefined
        : text.details.hierarchyChildren.replace('{names}',
          hierarchy.childNames.join(text.details.hierarchySeparator))
  /**
   * 各来源记录（#47）：只有同时拿到**指标身份**和**期次**才读——没有期次会读回这个指标的
   * 所有月份，几十期混成一块。日期取 `scheduledAt` 的日期部分（存的就是源给的发布日）。
   */
  const sourceWrites = useEventSourceWrites(event.eventNameKey === undefined ? undefined : {
    metricKey: event.eventNameKey, scheduledDate: event.scheduledAt.slice(0, 10)
  })
  /**
   * 预期是否唯一（#40 产品口径）：**两个来源的预期不同时，差异句整句不出现**——同一个实际值落在
   * 两个预期之间时，「高于/低于」的符号会翻转。判据是「预期是否唯一」，不是「这一次碰巧同向」。
   */
  const consensusNotUnique = sourceWrites?.state === 'available'
    && fieldConflicts(sourceWrites.rows).some((conflict) => conflict.field === 'consensus')
  const shownSource: MarketCalendarSource = sourceAgrees
    ? source
    : { eventType: event.eventType, status: 'success', sourceObservedAt: event.sourceObservedAt }
  /**
   * 事件说明（R36 #34）：按指标码的族取概念键，取不到就整段不画。
   * 未登记的族（中档、非美国、没有身份的行）读者看到的就是没有这一段——那是产品定的形态，
   * 不补一句「暂无说明」去替它兜底。
   */
  const explanation = calendarEventExplanation(event.eventNameKey, text.explanations)
  const structureImpact = marketStructureImpactOf(event.eventNameKey, resolveKey)
  const expiryEntry = event.eventNameKey === optionsExpiryEventKey && optionsExpiry !== undefined
    ? optionsExpiryEntryForDay([event], optionsExpiry)
    : undefined
  const inlineExpiry = expiryEntry === undefined
    ? undefined
    : optionsExpiryDayCopy(expiryEntry, resolveKey, (instant) => formatTime(instant, 'minute'))
  return <aside className="mi-economic-calendar__inspector mi-market-calendar__inspector" aria-live="polite">
    <p>{sourceLabel(text, event.source)} · {text.market.kinds[event.eventType]}</p><h2>{event.title}</h2>
    {/* 详情顶部「整条让丑牛查一遍」：三项一起派，回「已派 N 项」；一项都不可查时整颗不出现。 */}
    <CalendarBackfillAllAction
      available={['release-time', 'consensus', 'official-source'].some((item) =>
        backfill.itemOf(item as 'release-time' | 'consensus' | 'official-source')?.available === true)}
      onRequest={() => backfill.request()}
      text={text}
    />
    <p><MarketCalendarSourceStatus source={shownSource} text={text} variant="full" /></p>
    <dl className="mi-economic-calendar__metadata">
      {/* 合并后同一期可能发过多次（GDP 二读/三读）：**每一次排期都列出来**，只写合并后的那一个，
          读者会把二读当初值。序号是事实（第几次），时间也是事实，两者之间不写阶段名。 */}
      {event.releaseDates !== undefined && event.releaseDates.length > 1
        ? <div><dt>{text.details.time}</dt><dd>
          <span data-release-dates>{event.releaseDates.map((date, index) => <span key={date} data-release-date>
            {text.details.releaseOrdinal.replace('{index}', String(index + 1))} · {date}{index === event.releaseDates!.length - 1 ? '' : '　'}
          </span>)}</span>
        </dd></div>
        // 有写入口就交给那一份共享实现（与官方正文同一颗铅笔、同一句来源说明）；没接线时退回静态时刻。
        : releaseTimeClient === undefined || onReleaseTimeChanged === undefined
          ? <div><dt>{text.details.time}</dt><dd>
            {calendarDisplayDate(event.scheduledAt, timeZone)} {calendarDisplayTime(event.scheduledAt, timeZone)} {timeZoneLabel}
          </dd></div>
          : <CalendarReleaseTimeRow
            client={releaseTimeClient} eventKey={event.eventKey} text={text} timeZone={timeZone} timeZoneLabel={timeZoneLabel}
            backfill={backfillQueryOf('release-time')}
            // 有实际值＝这条已经发布过，时刻是历史，不给铅笔（判据与官方正文同一处 `canEditReleaseTime`）。
            released={event.providerActual !== null} onChanged={async () => onReleaseTimeChanged()}
            value={{
              ...(event.scheduledAt === undefined ? {} : { scheduledAt: event.scheduledAt }),
              // 日期型行只有「哪一天」是事实：它自己那个日历日，不随手区换算法。
              scheduledDate: event.scheduledAt.slice(0, 10),
              source: event.releaseTimeSource === 'user-edited' ? 'user-edited'
                : event.releaseTimeSource === 'web-backfill' ? 'web-backfill'
                  : event.timePrecision === 'date' ? 'date-only' : 'official',
              ...(event.releaseTimeDomain === undefined ? {} : { domain: event.releaseTimeDomain })
            }}
          />}
      <div><dt>{text.market.observed}</dt><dd>{formatTime(event.sourceObservedAt, 'second')}</dd></div>
      {/* 国家位可能是**空**（`GLB` 这类没有国家的辖区，判据在 `calendarCountryLabel` 一处）：
          空的时候只写来源，别留一个「 · 」在前面——那看起来像丢了一格数据。 */}
      <div><dt>{text.details.source}</dt><dd data-market-country>{[calendarCountryLabel(event, text), sourceLabel(text, event.source)].filter(Boolean).join(' · ')}</dd></div>
      {/* 源原文标题（用户 2026-12-09）：与名表名合并成一行后，源的说法放这里，信息一个字不丢。 */}
      {event.sourceTitle === undefined ? null
        : <div data-market-source-title><dt>{text.details.sourceTitle}</dt><dd>{event.sourceTitle}</dd></div>}
      {/* 源没给重要性就是「未提供」：不许挑一档顶上去（读者会以为那是源的判断）。 */}
      <div data-market-importance><dt>{text.details.importance}</dt><dd>{event.importance === undefined
        ? text.market.missingValue
        : text.market.importance[event.importance as 'high' | 'medium' | 'low']}</dd></div>
    </dl>
    {/* 事件说明（R36 #34）：固定文案，按指标码的族取概念键；同一指标每次打开逐字相同。
        **取不到键整段不渲染**——不留空标题、不写「暂无说明」、不拿别的族的文案顶上。
        它和后面的 AI 解读是两段东西：这里永远是我们写的，那边带生成时刻与依据范围。 */}
    {structureImpact === undefined ? null : <MarketStructureDayBlock copy={structureImpact} />}
    {expiryBlock ?? (inlineExpiry === undefined ? null : <OptionsExpiryDayBlock copy={inlineExpiry} />)}
    {explanation === undefined ? null : <section className="mi-calendar-explanation" data-calendar-explanation
      /* 静态参考，不进播报：宿主 `<aside>` 是 aria-live="polite"，不关这一层的话，
         读者每选一条事件就会被整段说明朗读一遍（≈500 字）。子层 off，宿主那行不动。 */
      aria-live="off">
      {explanation.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    </section>}
    {/* AI 解读（用户 2026-12-13）：与抽屉那一面是**同一个组件**、同一套标签/值 + 行尾那颗图标，
        位置也一致——固定说明之后、三行值之前。两处不许各写一套按钮。 */}
    <CalendarEventInterpretation
      eventKey={event.eventKey}
      text={text}
      client={interpretationClient ?? macro}
      resolveText={resolveKey} />
    {/* 各来源记录（#47）：一个来源一块，narwhal 与 0xrouter 各写什么并排看，不拼成一条。 */}
    {sourceWrites?.state === 'available'
      ? <EventSourceWritesBlocks rows={sourceWrites.rows} text={text}
          // 日期型事件（源没给时刻）整块只写日期：以前 00:00Z 被换算成 08:00 GMT+8，像编了一个时刻。
          dateOnly={event.timePrecision === 'date'} />
      : null}
    {/* 事件内容（用户 2026-11-13 #7；边界由 Chief 2026-11-16 划）：只用记录里已有的字段，
        取不到就如实说，不拿别的事件凑。数据里还没有一句话式的事件描述，所以这一段现在能给的是
        「它覆盖哪些指标」与「它是哪一条」；描述从哪来要产品定，落到库里之后在这里加一行。 */}
    <section className="mi-calendar-content" data-calendar-content>
      <h3>{text.details.content}</h3>
      <dl className="mi-economic-calendar__metadata">
        <div data-content-coverage><dt>{text.details.contentCoverage}</dt><dd>{coverageText}</dd></div>
        <div data-content-identity><dt>{text.details.contentIdentity}</dt><dd>{identityText}</dd></div>
        <div data-content-official={official.kind}><dt>{text.details.contentOfficial}</dt><dd>
          {official.kind === 'verified'
            // 外链走系统浏览器，不在应用内打开；读屏名写全（机构 + 完整地址）。
            ? <a href={official.url} target="_blank" rel="noreferrer" data-official-link
              title={`${official.agency} · ${official.basis}`}
              aria-label={`${official.agency} · ${official.url}`}>{`${official.agency} · ${official.url}`}</a>
            : official.kind === 'pending' ? text.details.contentOfficialPending : text.details.contentOfficialNoCode}
          {/* 行尾那颗「让丑牛查官网」：只有码表待核才是缺口，判据由主进程给（available）。 */}
          <CalendarBackfillQuery
            ariaLabelKey="pages.intelligence.portal.calendar.details.backfill.queryOfficial"
            item="official-source"
            onSelect={() => { const query = backfillQueryOf('official-source'); query.onSelect() }}
            resolveText={resolveKey}
            text={text}
            view={backfill.itemOf('official-source')}
          />
        </dd></div>
        {/* 指标层级（用户 2026-11-17）：子项说清「属于谁」，母项列出「由哪些分项组成」。
            名字由服务端从层级表取；两样都拿不到时**整行不画**，不留空标签。 */}
        {hierarchyText === undefined ? null : <div data-content-hierarchy>
          <dt>{text.details.contentHierarchy}</dt><dd>{hierarchyText}</dd>
        </div>}
        {/* 数值修订（用户 2026-11-20）：只在有身份时出现；没有身份整块不渲染。 */}
        <div data-content-revisions><EventValueRevisions event={event} text={text} /></div>
      </dl>
    </section>
    {/* 三行值 + 其中两行的人工录入。预期差那一行仍在这里渲染：它读的必须是这一行现在显示的两个数，
        读者改完值之后不能还停在旧值上——所以由这一层把渲染交给它，公式仍在契约那一处。 */}
    {event.eventType === 'economic-indicator' ? <MarketValueRows event={event} text={text}
      consensusBackfill={backfillQueryOf('consensus')}
      {...(valueClient === undefined ? {} : { client: valueClient })}
      {...(onValueChanged === undefined ? {} : { onValueChanged })}
      renderSurprise={(shown) => {
        const shownSurprise = assessMarketCalendarSurprise(
          shown.actual === undefined ? null : { displayValue: shown.actual },
          shown.consensus === undefined ? null : { displayValue: shown.consensus }
        )
        return shown.actual === undefined ? null : <div data-market-value="surprise" data-surprise={toCalendarSurpriseView(shownSurprise)}
          data-multi-consensus={consensusNotUnique ? 'true' : undefined}>
          <span>{text.market.surprise}</span><strong>{consensusNotUnique
            ? text.details.sourceWritesUncomparable
            : surpriseText(shownSurprise, text, language)}</strong>
        </div>
      }} /> : null}
    {event.officialLink ? <div data-linked-official-values>
      <div data-linked-value="officialActual"><span>{text.market.officialActual}</span><strong>{event.officialLink.officialActual?.displayValue ?? text.market.missingValue}</strong></div>
      <div data-linked-value="officialPrevious"><span>{text.market.officialPrevious}</span><strong>{event.officialLink.officialPrevious?.displayValue ?? text.market.missingValue}</strong></div>
      <p data-linked-time-source>{event.officialLink.timeDisplaySource === 'official-scheduled' ? text.market.linkedTimeOfficial : event.officialLink.timeDisplaySource === 'provider-scheduled' ? text.market.linkedTimeProvider : text.market.linkedTimePending} · {event.officialLink.displayScheduledAt ?? text.market.missingValue}</p>
    </div> : null}
    <p className="mi-economic-calendar__comparison-rule">{text.market.comparison}</p>
  </aside>
}

/** The drawer's sentence for one assessment; no number is printed without a presentation. */
function surpriseText(
  assessment: MarketCalendarSurpriseAssessment,
  text: EconomicCalendarText,
  locale: 'zh-CN' | 'en-US'
): string {
  const direction = toCalendarSurpriseView(assessment)
  if (direction === 'consensus-unavailable') {
    return assessment.reason === 'missing-consensus' ? text.market.surpriseUnavailable : text.market.surpriseNotComparable
  }
  const label = direction === 'beat' ? text.market.surpriseBeat
    : direction === 'miss' ? text.market.surpriseMiss : text.market.surpriseInline
  if (direction === 'inline' || assessment.presentation === null) return label
  return `${label} ${formatReadableAnalysisValue(assessment.presentation.value, assessment.presentation.unit, locale)}`
}
