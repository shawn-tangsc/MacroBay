import { Button } from 'antd'
import { CircleSlash, Info, RefreshCw, TriangleAlert } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { Popover } from '@platform/ui/components/popover'
import { fillLabelParams } from '@platform/ui/components/textKeyParams'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { CardStatusLight } from '@platform/ui/components/card-status-light'
import type {
  DvolCardSection,
  DvolReadingView,
  OptionSkewCardSection,
  SentimentOptionsCardResult
} from '../../../../contracts/intelligenceQueryContracts'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { cardZodiacIdentityFor } from '../../../pages/intelligence/cardZodiacIdentity'
import type { DashboardSentimentOptionsState } from '../../../pages/intelligence/useDashboardSentimentOptionsCard'
import type { DashboardFearGreedState } from '../../../pages/intelligence/dashboardFearGreedModel'
import { deribitOptionsUrl } from '../../../pages/intelligence/optionsExpiryVenueLink'
import { SentimentGauge } from './SentimentGauge'
import { ChartPlaceholder, FearGreedChart, SkewChart } from './DefensivePremiumCharts'
import { buildVolatilityOverlay } from './defensivePremiumVolatility'
import type { SourceCellOff } from '../shared/sourceCellOff'
import type { DefensivePremiumCardText } from './defensivePremiumCardText'
import '../../../shared/styles/sourceAvailability.css'
import './defensivePremiumVolatility.css'
import './defensivePremiumDvol.css'

const TEXT_PREFIX = 'pages.intelligence.portal.dashboard.defensivePremium'

/**
 * DVOL 那一条的句子（用户与 Chief 2026-12-13 收口后的口径）：BTC/ETH 各读各的、各带自己的时点。
 *
 * 四态**只有一种出字**：
 * - `not-connected`（我们还没接）→ 整行不画。这是我们自己的进度词，不上读者屏（21af）。
 * - `empty`（确实没有读数）→ 整行不画；不写「暂无读数」、不写 0、不留空占位。
 * - `available` → 值 + 该端的日期；两端同一天才共用一个「截至」，否则各自带。
 * - `unavailable`（读不到）→ 两端都读不到时只写一句「DVOL · 暂时读不到」，原因码不进这一行
 *   （放卡级 ⓘ / 详情）。一端有值一端读不到：只画有值那端，读了半天那一端照实写。
 *
 * 「没有」与「拿不到」必须分开（用户口径）：所以 empty 是**不画**，unavailable 是**写一句**。
 *
 * 返回两段而不是一句话：**时刻必须自己是一段**（`<span>` + nowrap）。用户 2026-12-13 的截图里
 * 「截至」被折成「截」「至」两行，就是因为整行一句话、又允许任意断行。
 */
function dvolRowParts(
  section: DvolCardSection,
  text: DefensivePremiumCardText
): Readonly<{ readings: string; asOf?: string }> | undefined {
  if (section.state === 'not-connected') return undefined
  const readings = [section.btc, section.eth] as const
  const labels = [text.dvol.label, text.dvol.eth] as const
  const available = readings.filter((reading): reading is Extract<DvolReadingView, { state: 'available' }> => reading.state === 'available')
  if (available.length === 0) {
    // 一条真读数都没有：全都「读不到」才写一句；全都「没有」就整行不画。
    return readings.some(reading => reading.state === 'unavailable')
      ? { readings: `${text.dvol.label} · ${text.dvol.unavailable}` }
      : undefined
  }
  // 两端都有值且同一天 → 共用一个「截至」；其余情况每端带自己的日期。
  const sharedDay = available.length === readings.length && available.every(reading => reading.day === available[0]!.day)
    ? available[0]!.day
    : undefined
  const segments: string[] = []
  for (const [index, reading] of readings.entries()) {
    const label = labels[index]!
    if (reading.state === 'available') {
      segments.push(sharedDay === undefined
        ? fillLabelParams(text.dvol.withDay, { label, value: reading.value.toFixed(1), date: reading.day })
        : `${label} ${reading.value.toFixed(1)}`)
    } else if (reading.state === 'unavailable') {
      segments.push(`${label} ${text.dvol.unavailable}`)
    }
    // empty：这一端不画。
  }
  const body = segments.join(' / ')
  return sharedDay === undefined
    ? { readings: body }
    : { readings: body, asOf: fillLabelParams(text.dvol.asOf, { date: sharedDay }) }
}

/** 涨跌幅的一位小数写法：正数带 +，负数用减号；数据算出来是多少就写多少，不四舍五入成整数。 */
function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1).replace('-', '−')}%`
}
const TITLE_ID = 'mi-defensive-premium-title'
const FEAR_GREED_HEADING_ID = 'mi-defensive-premium-fear-greed-heading'
const SKEW_HEADING_ID = 'mi-defensive-premium-skew-heading'

/**
 * 恐惧与防跌溢价（定稿 §4.2）：内容行三列并排——仪表盘 112、恐惧贪婪格、BTC 偏斜格；
 * 结论单独一行、跨全宽（`grid-column: 1 / -1`）。没有断点、没有右列分支。
 *
 * 两条线各画各的轴：指数 0–100 和百分点不能叠在一张图上。偏斜没接入就写未接入，不画一条假平线。
 */
export function SentimentOptionsCard({ state, text, onRefresh, onViewSource, cellOff }: Readonly<{
  state: DashboardSentimentOptionsState
  text: DefensivePremiumCardText
  onRefresh: () => void
  onViewSource: () => void
  cellOff?: SourceCellOff
}>): React.ReactElement {
  const dataText = useProductTextKey()
  // 身份解析（哪只动物配这个模块）归产品；徽记的画法在平台件里。
  const zodiacIdentity = cardZodiacIdentityFor({ moduleId: 'fear-greed' }, dataText)
  /** 偏斜格名点开的地址（Deribit 的 BTC 期权页）；来源定义表给不出基址时是 undefined，退回纯文字。 */
  const skewSourceUrl = deribitOptionsUrl('BTC')
  const result = state.state === 'available' ? state.result : undefined
  const fearGreed = result?.fearGreed
  const skew = result?.optionSkew
  const bothUnavailable = fearGreed?.state === 'unavailable' && skew?.state === 'unavailable'
  const bothEmpty = fearGreed?.state === 'empty' && skew?.state === 'empty'
  /** 一张卡只能有一个整块状态面：首读失败、两半都读不到、两半都没有。它下面不出三个格、不出结论。 */
  const wholeCardState: 'error' | 'empty' | undefined = state.state === 'unavailable' || bothUnavailable
    ? 'error'
    : bothEmpty ? 'empty' : undefined
  // 标题行只出一颗动作，按定稿 §4.3⑤ 的优先级：未接入 > 被关掉 > 刷新。
  // 唯一例外是「偏斜未接入、恐惧贪婪读失败」——那一半正在失败，重试才是唯一有用的动作，
  // 「未接入」右格行内已经写了，所以这里拿刷新**换掉**「查看来源」，不是再加上一颗（AC-31）。
  const notConnected = skew?.state === 'not-connected'
  const fearGreedFailed = fearGreed?.state === 'unavailable'
  const showViewSource = wholeCardState === undefined && notConnected && !fearGreedFailed
  const showEnable = wholeCardState === undefined && !notConnected && cellOff !== undefined
  // 首帧（还没有过任何一次读数）标题行不出刷新：那时候按下去只是把同一件事再问一遍（PRD §6）。
  // 「有过读数、正在重读」才留一颗禁用的刷新，保住焦点与入口。
  const firstReading = state.state === 'loading' && state.hadReading !== true
  const showRefresh = !firstReading && wholeCardState === undefined && (notConnected ? fearGreedFailed : !showEnable)
  /** 卡头那颗状态灯的四档（Chief 2026-12-09）：两路状态合成，不新算一套读数。 */
  const statusTone: 'ok' | 'warn' | 'bad' | 'muted' = cellOff !== undefined
    ? 'muted'
    : fearGreed?.state === 'unavailable' && skew?.state === 'unavailable' ? 'bad'
    : fearGreed?.state === 'available' && skew?.state === 'available' && !fearGreed.stale && !skew.stale
      ? 'ok'
      : 'warn'
  const verdict = result && wholeCardState === undefined ? verdictPath(result) : undefined
  const percentile = fearGreed?.state === 'available' ? fearGreed.percentile : undefined
  const loading = state.state === 'loading'
  const price = result?.price
  /** 叠线（用户 2026-12-13）：VIX 缺 / 读不到 / 凑不出两条线时是 undefined —— 整块不画。 */
  const volatility = fearGreed?.state === 'available' && result?.vix !== undefined
    ? buildVolatilityOverlay({ fearGreed: fearGreed.points, vix: result.vix })
    : undefined
  /** DVOL 那一条：整卡可读时才画；偏斜那半自己没数也照画（两条腿互相独立）。 */
  const dvol = result?.dvol
  const dvolParts = dvol === undefined ? undefined : dvolRowParts(dvol, text)

  return <section className="mi-defensive-premium" aria-labelledby={TITLE_ID} data-testid="defensive-premium-card">
    {/* 头栏四样（用户 2026-11-24）：卡名、卡级 ⓘ、窗口、一颗卡级动作，24 高一整条。
        两个格名与档位词都下移到各自图下那一行（行高 22、与图间距 6），三轨与下面三列同宽，
        中轨空着。这一行挂在**卡级**（`grid-column: 1 / -1`）：整卡读失败/空时它留着——那时 ⓘ 最需要；
        三个名字跟着三列一起收起来，下面已经被一张状态面替掉，留着名字等于给空格子立标题。 */}
    <div className="mi-defensive-premium__topbar">
      <div className="mi-defensive-premium__topbar-lead" data-card-head>
        <IdentityBadge {...zodiacIdentity} glyphOnly />
        <h2 id={TITLE_ID} data-card-title-with-zodiac><IdentityBadgeName {...zodiacIdentity} /><span className="identity-badge__card-name">{text.title}</span></h2>
        {/* 警告灯在徽记与卡名之间（用户 2026-12-09）。DOM 写在 h2 之后、靠 order 排到第 2 位：
            读屏先念卡名，再念状态词。颜色只是第二信号，读屏名是「已更新／可能有旧数据／这次没读到／未启用」四句里的一句。 */}
        <span data-card-head-light><CardStatusLight tone={statusTone} /></span>
        <Popover lines={[{ labelKey: `${TEXT_PREFIX}.titleInfo` }]} resolveText={dataText}
          trigger={triggerProps => (
            <IconButton {...triggerProps} ariaLabelKey="pages.intelligence.portal.dashboard.defensivePremium.titleInfoLabel" icon={Info} resolveText={dataText} size="sm" variant="plain" />
          )} />
        {/* 窗口是整卡的事（用户 2026-11-23 定的排布）：贴卡名读，不放到最右那一轨。 */}
        <span className="mi-defensive-premium__window">{dataText(`${TEXT_PREFIX}.window`)}</span>
      </div>
      <div className="mi-defensive-premium__topbar-tail">
        {/* 头栏只剩四样（用户 2026-11-24）：卡名、卡级 ⓘ、窗口、一颗卡级动作。两个格名与档位词
            都下移到各自图下那一行；中轨因此空着，三轨模板留着不拆。 */}
        <div className="mi-defensive-premium__topbar-actions">
          {/* 整卡只留一颗动作：未接入时是「查看来源」，其余可读状态下是刷新；整块状态面自己带动作，
              这一轨不再给第二颗（AC-14）。 */}
          {/* 动作一律 24 高（`md`）：文字按钮是 24，图标按钮若用 22，换态时会跳 2px。 */}
          {showRefresh ? <IconButton ariaLabelKey="pages.intelligence.portal.dashboard.defensivePremium.action.refresh" icon={RefreshCw} resolveText={dataText} size="md" variant="plain"
            onSelect={onRefresh} disabled={loading} className="mi-defensive-premium__refresh" /> : null}
          {/* 这一格被读者关掉时，「去启用」也只在头栏；格内不再放按钮（AC-31）。 */}
          {showEnable && cellOff !== undefined
            ? <Button size="small" onClick={cellOff.onOpenSources} className="mi-defensive-premium__source-action">{text.action.enable}</Button>
            : null}
          {showViewSource ? <Button size="small" onClick={onViewSource} className="mi-defensive-premium__source-action">
            {text.action.viewSource}
          </Button> : null}
        </div>
      </div>
    </div>

    {wholeCardState === 'error' ? <StateView state="error" reasonCode="unreadable"
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRefresh }} />
      : wholeCardState === 'empty' ? <StateView state="empty" reasonCode="not-yet" />
        : <>
          {/* 三格顺序（用户 2026-11-22）：恐惧贪婪走势 | 仪表 | 偏斜走势——仪表居中，两张走势各一边。 */}
          <div className="mi-defensive-premium__col" data-half="fear-greed">
            {/* 图位：曲线、加载空图框、或一块「这一格怎么没数」的状态块——三种都占同一个高度，
                所以未接入/读不到时那一列不会塌成一行、留一大片空白。 */}
            {cellOff !== undefined
              ? <StateSlot tone="disabled" stateAttribute="disabled" icon={<CircleSlash size={14} aria-hidden="true" />}
                sentence={fillLabelParams(dataText('pages.intelligence.portal.data.sourcesNotEnabledWithSource'), { source: cellOff.sourceLabel })} />
              : fearGreed?.state === 'unavailable'
                ? <StateSlot tone="unreadable" stateAttribute="unreadable" icon={<TriangleAlert size={14} aria-hidden="true" />}
                  sentence={dataText('pages.intelligence.portal.data.temporarilyUnavailable')} />
                : fearGreed?.state === 'empty'
                  ? <StateSlot tone="empty" stateAttribute="empty" sentence={text.empty} />
                  : loading
                    ? <ChartPlaceholder axisLabel={text.fearGreed.axis} />
                    : fearGreed?.state === 'available' && fearGreed.points.length > 0
                      ? <FearGreedChart points={fearGreed.points} overlay={volatility} baselineLabel={volatility === undefined ? undefined : text.volatility.baselineLine}
                        ariaLabel={volatility === undefined
                          /* 没有叠线：这张图就是 0–100 的指数走势，照旧用指数那句。 */
                          ? chartAria({
                            ariaLabel: text.chart.fearGreedAria, summary: text.chart.fearGreedSummary,
                            days: fearGreed.points.map(point => point.day),
                            first: String(fearGreed.points[fearGreed.points.length - 1]!.score),
                            last: String(fearGreed.points[0]!.score)
                          })
                          /* 有叠线：轴是 40–200 的倍数轴，不能再念「纵轴 0 到 100」（用户 2026-12-13 真机）。 */
                          : fillLabelParams(text.volatility.chartAria, {
                            from: volatility.days[0] ?? '', to: volatility.days[volatility.days.length - 1] ?? ''
                          })} />
                      : null}
            {/* 格名下移到图下（用户 2026-11-24）：与两侧的名字同一行，行高 22、与图间距 6。 */}
            <div className="mi-defensive-premium__col-foot" data-half-foot="fear-greed">
              <div className="mi-defensive-premium__col-foot-head">
                {/* 行名只有格名（用户 2026-11-22）：量程就在刻度上（0/50/100），不再后缀一遍。 */}
                <h3 id={FEAR_GREED_HEADING_ID}>{text.fearGreed.name}</h3>
                <Popover resolveText={dataText} lines={[
                  { labelKey: `${TEXT_PREFIX}.fearGreed.info.volatility` },
                  percentile
                    ? { labelKey: `${TEXT_PREFIX}.fearGreed.info.percentile`, params: { percentile: String(percentile.value) } }
                    : { labelKey: `${TEXT_PREFIX}.fearGreed.info.percentileInsufficient` },
                ]} trigger={triggerProps => (
                  <IconButton {...triggerProps} ariaLabelKey="pages.intelligence.portal.dashboard.defensivePremium.fearGreed.infoLabel" icon={Info} resolveText={dataText} size="sm" variant="plain" />
                )} />
              </div>
              {/* 这一格的值在仪表盘那一列，这里只放「偏旧」这类陈旧状态（AC-20 照旧要标）。 */}
              {fearGreed?.state === 'available' && fearGreed.stale
                ? <span className="mi-defensive-premium__headline-tail" data-stale="fear-greed">
                  <StatusPill tone="warn" labelKey={`${TEXT_PREFIX}.stale.pill`} resolveText={dataText} />
                  <span>{fillLabelParams(text.stale.stopsAt, { date: fearGreed.latestDay })}</span>
                </span>
                : null}
            </div>
          </div>

          {/* 中间那一列：仪表只回答「落在哪一档」，日期与状态词在各自那一格的读数行上（定稿 §4.4 / §4.5）。 */}
          <SentimentGauge state={toGaugeState(fearGreed)} titleId={FEAR_GREED_HEADING_ID}
            bucketLabels={text.fearGreed.buckets}
            {...(cellOff === undefined ? {} : { cellOff })} />

          <div className="mi-defensive-premium__col" data-half="skew">
            {skew === undefined && loading ? <>
              {/* 与正常态同构的占位：读数行、图框；转圈叠在图框里，不另占一行。 */}
              <ChartPlaceholder axisLabel={text.skew.axis} waitingLabel={text.loading} />
            </>
              : skew?.state === 'not-connected' ? <>
                <StateSlot tone="missing" sentence={text.skew.notConnected} />
              </>
                : skew?.state === 'available' ? <>
                {/* 1–2 个读数**也画点**（不连线）：画成空框读者会以为没采到（用户 2026-11-22）。
                    第 3 个读数起才连线（CHART_MIN_POINTS，画在 chartOptions 里），卡片这一层不再分支：
                    图下那句「已有 N 个、还差 M 个」按用户 2026-11-24 的「废话」删掉了。 */}
                <SkewChart points={skew.points}
                  ariaLabel={chartAria({
                    ariaLabel: text.chart.skewAria, summary: text.chart.skewSummary,
                    days: skew.points.map(point => point.day),
                    first: skew.points[skew.points.length - 1]!.riskReversal.toFixed(1),
                    last: skew.points[0]!.riskReversal.toFixed(1)
                  })} />
              </> : skew?.state === 'empty' ? <>
                {/* 偏斜用自己的空态句：借用 `text.empty` 会让这半显示「暂无已采集的恐惧与贪婪指数」。 */}
                <StateSlot tone="empty" stateAttribute="empty" sentence={text.skew.empty} />
              </>
                : skew === undefined ? null : <>
                    <StateSlot tone="unreadable" sentence={skewUnavailableText(skew, text)} />
                </>}
            {/* 右半的格名、半条 ⓘ 与读数一起下移到图下（用户 2026-11-24），整行**居中**：
                名字、ⓘ、分隔号、值依次排，读数不再顶到行末；名字不折行不截断，挤的时候折的是读数那串。 */}
            <div className="mi-defensive-premium__col-foot" data-half-foot="skew">
              <div className="mi-defensive-premium__col-foot-head">
                <h3 id={SKEW_HEADING_ID}>
                  {/* 用户 2026-11-27：格名可点，点了直接去 Deribit 的比特币期权页。地址由
                      `deribitOptionsUrl` 给（基址取来源定义表），这里不写第二份 URL；它答不出基址时
                      退回纯文字——不画一条点了没用的链接。外链靠 `target="_blank"` 走主窗的
                      deny + 宿主 `openExternal`，不在本窗口跳转。 */}
                  {skewSourceUrl === undefined
                    ? text.skew.name
                    : <a className="mi-defensive-premium__title-link" href={skewSourceUrl}
                      target="_blank" rel="noreferrer" data-skew-source-link
                      aria-label={fillLabelParams(text.skew.openSourceAria, { name: text.skew.name })}>
                      {text.skew.name}
                    </a>}
                </h3>
                <Popover resolveText={dataText} lines={[
                  { labelKey: `${TEXT_PREFIX}.skew.info.definition` },
                  { labelKey: `${TEXT_PREFIX}.skew.info.relative` },
                  { labelKey: `${TEXT_PREFIX}.skew.info.since` },
                ]} trigger={triggerProps => (
                  <IconButton {...triggerProps} ariaLabelKey="pages.intelligence.portal.dashboard.defensivePremium.skew.infoLabel" icon={Info} resolveText={dataText} size="sm" variant="plain" />
                )} />
              </div>
              {skew?.state === 'available'
                ? <span className="mi-defensive-premium__headline-tail mi-defensive-premium__headline-tail--foot" data-half-readout>
                  <strong className="mi-defensive-premium__headline-value" data-skew-value>{skew.latest.riskReversal.toFixed(1)}</strong>
                  <span>{text.skew.unit}</span>
                  {skew.direction.kind === 'unknown' ? null : <>
                    <span aria-hidden="true" className="mi-defensive-premium__foot-sep">·</span>
                    <span data-skew-direction={skew.direction.kind}>{text.skew.direction[skew.direction.kind]} · {text.skew.direction.window}</span>
                  </>}
                  {skew.stale
                    ? <span className="mi-defensive-premium__stale" data-stale="skew">
                      <StatusPill tone="warn" labelKey={`${TEXT_PREFIX}.stale.pill`} resolveText={dataText} />
                      <span>{fillLabelParams(text.stale.stopsAt, { date: skew.latestDay })}</span>
                    </span>
                    : null}
                </span>
                : null}
            </div>
            {/* DVOL 是**这一格自己的下一行**（用户 2026-12-13 截图：塞进 col-foot 的 flex 行里被挤成两行、
                「截至」还被拆开）。它不放进 col-foot、不与偏斜读数用「·」串句：独立行、独立标签、独立时刻。
                没接 / 确实没有 → 整行不画；读不到 → 一句「暂时读不到」。 */}
            {dvolParts === undefined ? null : <p className="mi-defensive-premium__dvol" data-dvol-state={dvol?.state}>
              <span className="mi-defensive-premium__dvol-readings">{dvolParts.readings}</span>
              {dvolParts.asOf === undefined
                ? null
                : <span className="mi-defensive-premium__dvol-asof">{dvolParts.asOf}</span>}
            </p>}
          </div>
        </>}

    {/* 结论行按需显示（用户 2026-12-01）：方向判得出来时整块不渲染——连上面那条分隔线与上距
        一起没有；只有偏斜有读数却判不出方向时才出现。
        **卡高不写死**（界面设计 2026-12-13 纠正）：高度由内容决定 = 头栏 + 三列（图 194 + 名字行）
        + 有读数时的 DVOL 行（11/1.5，一行 16.5）+ 需要时的结论行；具体数字以真机量为准，
        此前「唯一允许的两档高度 214 / 247」的说法在这一版作废。
        所以加载中也不放 `&nbsp;` 占位：那块的唯一作用就是「换态时卡底不跳」，与本条直接冲突。
        卡上没有来源行——来源身份在卡头 ⓘ 与两格的格名上说，定稿 219 的组成里也没有那一行。 */}
    {/* 叠线的图例与限定句（用户 2026-12-13）：VIX 缺 / 读不到时整块不画，不留空框。
        图例必须带绝对值与「截至」；限定句只此一句，不再加第二句说明。 */}
    {volatility !== undefined && !wholeCardState
      ? <div className="mi-defensive-premium__volatility" data-volatility-legend>
        <div className="mi-defensive-premium__volatility-legend">
          <span><i data-series="fear-greed" aria-hidden="true" />{text.volatility.legendFearGreed}</span>
          <span><i data-series="vix" aria-hidden="true" />{fillLabelParams(text.volatility.legendVix, {
            from: String(volatility.legend.from),
            to: String(volatility.legend.to),
            change: formatPercent(volatility.legend.changePercent),
            asOf: volatility.legend.asOf
          })}</span>
        </div>
        <p className="mi-defensive-premium__volatility-note">{text.volatility.note}</p>
      </div>
      : null}

    {/* 卡底那句（用户 2026-12-13）：价格与 VIX 都要有读数才画；缺一个就整句不画，不写半句。 */}
    {volatility !== undefined && price?.state === 'available' && !wholeCardState
      ? <p className="mi-defensive-premium__volatility-line" data-volatility-line>{fillLabelParams(
        text.volatility.cardLine,
        {
          days: String(price.spanDays),
          priceReturn: formatPercent(price.pct),
          vixChange: formatPercent(volatility.legend.changePercent)
        }
      )}</p>
      : null}

    {verdict && !wholeCardState
      ? <p className="mi-defensive-premium__verdict" data-verdict>{fillLabelParams(dataText(verdict.key), verdict.params ?? {})}</p>
      : null}
  </section>
}


/**
 * 图位上的状态块：这一格没有数要画时，句子就落在这里，占住与曲线相同的高度。
 * `stateAttribute` 给了就带上 `data-sentiment-state`（恐惧贪婪格的三种「没数」用它标记）。
 */
function StateSlot({ tone, sentence, icon, stateAttribute }: Readonly<{
  tone: 'disabled' | 'unreadable' | 'empty' | 'missing'
  sentence: string
  icon?: React.ReactNode
  stateAttribute?: 'disabled' | 'unreadable' | 'empty'
}>): React.ReactElement {
  return <p className="mi-defensive-premium__state-box" data-state={tone}
    {...(stateAttribute === undefined ? {} : { 'data-sentiment-state': stateAttribute })}>
    {icon}<span>{sentence}</span>
  </p>
}

/** 读屏名 = 原图描述 + 一句带窗口、点数与首末值的摘要；参数都是已格式化的字符串。 */
function chartAria(input: {
  ariaLabel: string
  summary: string
  days: readonly string[]
  first: string
  last: string
}): string {
  const newest = input.days[0]
  const oldest = input.days[input.days.length - 1]
  if (!newest || !oldest) return input.ariaLabel
  return `${input.ariaLabel} ${fillLabelParams(input.summary, {
    from: oldest, to: newest, count: String(input.days.length), first: input.first, last: input.last
  })}`
}

/** 读不到要分原因：连不上、来源不可用、这次没读出来，三句不许抄成一句（AC-11）。 */
function skewUnavailableText(section: Extract<OptionSkewCardSection, { state: 'unavailable' }>, text: DefensivePremiumCardText): string {
  if ('cause' in section && section.cause === 'connection-unavailable') return text.skew.unavailable.connection
  if ('cause' in section && section.cause === 'upstream-http-error') return text.skew.unavailable.source
  return text.skew.unavailable.read
}

function toGaugeState(section: SentimentOptionsCardResult['fearGreed'] | undefined): DashboardFearGreedState {
  if (!section) return { state: 'loading' }
  if (section.state === 'empty') return { state: 'empty' }
  if (section.state === 'unavailable') return { state: 'unavailable' }
  return { state: section.stale ? 'stale' : 'available', score: section.score, bucket: section.bucket, observedAt: section.observedAt }
}

/**
 * 结论行的唯一产物是「**为什么暂不判方向**」（用户 2026-12-01：需要才显示，不需要就删掉）。
 *
 * - 方向判得出来（走阔 / 收窄 / 基本没动）→ 返回 `undefined`，整块连同分隔线与上距都不渲染。
 *   那种句子只是复述：档位词印在弧下方，方向与窗口印在偏斜那行末尾，第三遍没有新信息。
 * - 偏斜读不到 / 未接入 / 空 → 也返回 `undefined`：那几件事由偏斜半行内的状态句说，只有一处。
 * - 偏斜**有读数、但判不出方向** → 返回那三句之一（不够 5 天 / 停在 {date} / 不连续）。
 *
 * 三句原因**不再按情绪档分三份**：同一个原因只有一句话，档位词不在这行重复。
 */
export function verdictPath(result: SentimentOptionsCardResult): { key: string; params?: Readonly<Record<string, string>> } | undefined {
  if (result.optionSkew.state !== 'available') return undefined
  const direction = result.optionSkew.direction
  if (direction.kind !== 'unknown') return undefined
  // 「停在 {date}」的日期取偏斜那行同一个源日标签，不另算一次。
  return direction.reason === 'stale'
    ? { key: `${TEXT_PREFIX}.verdict.stale`, params: { date: result.optionSkew.latestDay } }
    : { key: `${TEXT_PREFIX}.verdict.${direction.reason}` }
}
