import { LiveBadge } from './CrossAssetLiveBadge'
import { crossAssetWindows, type CrossAssetWindow } from './crossAssetWindowReturns'
import { crossAssetWindowReturns } from './crossAssetWindowReturns'
import type { CrossAssetId, CrossAssetMetric, CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import type { MacroMarketSnapshotReading } from '../../../../contracts/macro/macroMarketSnapshotContracts'
import type { productText } from '../../../shared/i18n/productText'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { crossAssetRowSources, type CrossAssetRowSourceId } from './crossAssetRowSource'
import { crossAssetSignedValue } from './crossAssetFormat'
import { crossAssetTextKeys } from './crossAssetTextKeys'
import { LoadingState } from '@platform/ui/components/loading'
import { IconButton } from '@platform/ui/components/icon-button'
import { Popover as FocusPopover } from '@platform/ui/components/popover'
import { Info } from 'lucide-react'
import { TriangleAlert } from 'lucide-react'
import { fillLabelParams } from '@platform/ui/components/textKeyParams'
import { macroReadingStale } from './crossAssetFreshness'

/**
 * 市场状态表里三行行情（纳指 / BTC / ETH）与它们共用的单元格、空行、末次收盘说明。
 *
 * 从 `CrossAssetObservationPanel` 抽出来，只为一件事：那个文件被体积门禁挡在 500 行线上。
 * 抽的是**渲染**，不是新行为——同一个 Props、同一批键、同样的 `data-*` 标记，行为一模一样。
 */
/**
 * 行名旁那颗 ⓘ：这一行的**说明句**（原来印在名字下面那行灰字）。
 *
 * 一律用平台浮层：同一张表里同类入口不许两种形状——美元/黄金这类行除了说明句，还可能带
 * 「偏旧 · 截至 …」，多行就得是浮层；只有一句的行也走同一个（用户 2026-11-16：正文不留说明文字）。
 */
export function RowHint({ id, name, lines }: { id: string; name: string; lines: readonly string[] }): React.ReactElement | null {
  const resolveText = useProductTextKey()
  if (lines.length === 0) return null
  return <FocusPopover content={<div className="mi-cross-asset__row-hint" data-row-hint={id}>
    {lines.map((line, index) => <p key={index}>{line}</p>)}
  </div>}
    trigger={(triggerProps) => (
      <IconButton ariaLabelKey={crossAssetTextKeys.rowHint} ariaLabelParams={{ name }} expanded={triggerProps.expanded} icon={Info}
        onBlur={triggerProps.onBlur} onFocus={triggerProps.onFocus} onMouseEnter={triggerProps.onMouseEnter}
        onMouseLeave={triggerProps.onMouseLeave} onSelect={triggerProps.onSelect}
        resolveText={resolveText} size="sm" variant="plain" />
    )} />
}

/**
 * 行名 + 那颗 ⓘ：**同一个 inline-flex 容器**，`nowrap`、`gap` 归容器、图标 `flex:none`。
 *
 * 原来 span 是 `display: block`，图标作为行内元素被挤到第二行（用户 2026-11-18：「icon 为啥要换行？
 * 放到标题前面或者后面去呀」）。名字短的是「名字 ⓘ」，长名字（纳斯达克 100）也只把这一组所在的行
 * 撑住，标签（代理/休市/实时）留在这个容器外面，窄列时它们自己换行，但图标永远贴着名字。
 *
 * `source` 有值时行名本身是那条页面的链接（用户 2026-11-27：美元/黄金的名字要能点）：
 * **可见文字一个都不加**（没有图标、没有 ↗），可点只靠 hover/focus 的下划线表达；
 * 读屏名由 `aria` 说出**去哪**——可见文字只有行名，读屏不该只听到「链接 美元 DXY」。
 */
export function RowName({ name, hint, source }: {
  name: string
  hint?: React.ReactNode
  source?: Readonly<{ href: string; aria: string }>
}): React.ReactElement {
  return <span className="mi-cross-asset__row-name">{hint}
    {source === undefined ? name : <a
      className="mi-cross-asset__row-source"
      href={source.href}
      // 外链走法沿用资金面那三行：`_blank` 让点击成为一次「开新窗口」请求，主窗 handler 一律 deny
      // 并交给宿主 openExternal；这里不 window.open、也不在本窗口跳转（会把应用导航走）。
      target="_blank"
      rel="noreferrer"
      aria-label={source.aria}
      data-row-source>{name}</a>}
  </span>
}


/**
 * 行名指向各自的来源页（`crossAssetRowSources` 一处给地址与站点名）。
 *
 * 三种行状态（读到了 / 还在读 / 未接入）都走同一个函数：同一个名字在一种状态下能点、另一种点不了，
 * 就是用户反复说过的那句「同一件事两个判断，屏幕上就是一块有一块没有」。
 */
function rowNameSource(id: CrossAssetRowSourceId, name: string, resolveText: (key: string) => string): Readonly<{ href: string; aria: string }> {
  const source = crossAssetRowSources[id]
  return {
    href: source.url,
    aria: fillLabelParams(resolveText(crossAssetTextKeys.rowSourceLinkAria), { name, site: source.site })
  }
}

export function indexRowName(snapshot: CrossAssetSnapshot | undefined, text: Text): string {
  return snapshot?.indexSource === 'real' ? text.indexNames.real : text.indexNames.proxy
}

/** The provider sends five decimals; the panel shows the two a reader compares prices with. */
export function livePriceText(price: string): string {
  const value = Number(price)
  return Number.isFinite(value) ? value.toFixed(2) : price
}

export type Text = typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['crossAsset']
/** 市场状态表里的宏观驱动行：美债 10Y 与实际利率已搬进「国债收益率 · 日频」卡（2026-11-22）。 */
export type MacroDriverId = 'dxy' | 'gold'
export type RowMetrics = Readonly<Record<CrossAssetWindow, CrossAssetMetric>>
/**
 * 「最新」格的那一个值，以及它是**哪个来源**给的（Chief 2026-12-12）。
 *
 * 实时报价缺席不再印 `—`：库里那根最近收盘一直在（`snapshot.lastClosed`，两种模式都写），
 * 纳指那行早就这样回落了；BTC/ETH 两行漏了同一条回落，于是实时流一断，最新格空着，
 * 而 06:25Z 的收盘明明在。回落值**必须带自己的时刻**——不然读者会把 5 分钟前的收盘当成实时价。
 */
export function priceCellOf(
  snapshot: CrossAssetSnapshot | undefined,
  asset: CrossAssetId
): Readonly<{ text: string; source: 'quote' | 'last-closed' | 'missing'; at?: string }> {
  const quote = snapshot?.quotes?.[asset]
  if (quote && quote.state !== 'missing' && quote.price) return { text: quote.price, source: 'quote' }
  const lastClosed = snapshot?.lastClosed?.[asset]
  if (lastClosed !== null && lastClosed !== undefined && lastClosed.close !== '') {
    return { text: lastClosed.close, source: 'last-closed', at: lastClosed.at }
  }
  return { text: '—', source: 'missing' }
}

export function priceOf(snapshot: CrossAssetSnapshot | undefined, asset: CrossAssetId): string {
  return priceCellOf(snapshot, asset).text
}
export function value(metric: CrossAssetMetric | undefined, unit: string, empty: string): string {
  if (!metric || metric.state !== 'available') return empty
  // One formatter for both surfaces that print these figures: the table's cells and the reading line.
  return crossAssetSignedValue(metric.value, unit)
}
/** A stored level is a real number or nothing at all; it is never rounded into existence. */
export function levelText(reading: MacroMarketSnapshotReading | undefined): string {
  return reading && Number.isFinite(reading.level) ? reading.level.toFixed(2) : '—'
}
export function assetMetrics(snapshot: CrossAssetSnapshot | undefined, asset: CrossAssetId): RowMetrics | undefined {
  return snapshot && crossAssetWindowReturns({ range: snapshot.range, curves: snapshot.curves[asset], closedReturns: snapshot.closedReturns[asset] })
}
/** Windows the series could not answer stay `unavailable`, so the cell prints 无数据 rather than 0. */
export function macroMetrics(reading: MacroMarketSnapshotReading | undefined): RowMetrics | undefined {
  if (!reading) return undefined
  const metrics = {} as Record<CrossAssetWindow, CrossAssetMetric>
  for (const window of crossAssetWindows) {
    const percent = reading.returns[window]
    metrics[window] = percent === undefined ? { state: 'unavailable', reason: 'missing' } : { state: 'available', value: percent }
  }
  return Object.freeze(metrics)
}
export function WindowCells({ id, metrics, text }: { id: string; metrics?: RowMetrics; text: Text }): React.ReactElement {
  const resolveText = useProductTextKey()
  return <>{crossAssetWindows.map(window => {
    const metric = metrics?.[window]
    // A missing window is a dash in the cell and 无数据 in a tooltip: the column stays narrow and the
    // dash cannot be misread as a printed zero. The tooltip opens on focus as well as hover, so the
    // same sentence is reachable with the keyboard (a bare `title` reaches only the mouse).
    const percent = metric && metric.state === 'available' ? value(metric, '%', text.noData) : undefined
    const cell = <td key={window} data-asset-return={`${id}:${window}`}
      data-direction={metric?.state === 'available' ? Math.sign(metric.value) : 0}
      data-unavailable={percent === undefined ? 'true' : undefined}
      // 不可用的原因也带上：`missing` = 库里凑不出这一窗口的收盘对（真的没有）；
      // 「这一次还没落库」已经不会走到这里了——它由服务端回退到上一根完整的桶（Chief 2026-11-11）。
      data-window-reason={metric?.state === 'unavailable' ? metric.reason : undefined}
      aria-label={percent === undefined ? text.windowNoPair : undefined}>{percent ?? text.windowNoData}</td>
    // 不是真控件就不迁：单元格套 `tabIndex` + 浮层是假控件，说明改挂在可访问名上。
    return cell
  })}</>
}
/**
 * 那一路还在读：整行等，不给结论。
 *
 * 与 `PlannedStatusRow` 的区别只在最后一句——「未接入」是读完之后的事实，不能拿来填加载中的空档；
 * 等待区一律走平台 `LoadingState`（这条线不许自绘 spinner 或写一个 `loading…` 段落）。
 */
export function LoadingStatusRow({ id, text }: { id: MacroDriverId; text: Text }): React.ReactElement {
  const resolveText = useProductTextKey()
  return <tr data-status-row={id} data-connected="false" data-status-loading="true">
    <th scope="row"><RowName name={text.assetLabels[id]} source={rowNameSource(id, text.assetLabels[id], resolveText)}
      hint={<RowHint id={id} name={text.assetLabels[id]} lines={text.statusReads[id] ? [text.statusReads[id]] : []} />} /></th>
    <td colSpan={crossAssetWindows.length + 1} className="mi-cross-asset__not-connected"><LoadingState layout="inline" size="sm" label={text.loading} /></td>
  </tr>
}

/** No figure and no value cell at all: the row states the gap instead of filling it. */
export function PlannedStatusRow({ id, text }: { id: MacroDriverId; text: Text }): React.ReactElement {
  const resolveText = useProductTextKey()
  return <tr data-status-row={id} data-connected="false">
    <th scope="row"><RowName name={text.assetLabels[id]} source={rowNameSource(id, text.assetLabels[id], resolveText)}
      hint={<RowHint id={id} name={text.assetLabels[id]} lines={text.statusReads[id] ? [text.statusReads[id]] : []} />} /></th>
    <td colSpan={crossAssetWindows.length + 1} className="mi-cross-asset__not-connected"><span>{text.notConnected}</span><small>{text.notConnectedHint}</small></td>
  </tr>
}
/**
 * A daily FRED close. The 最新 cell prints the level at two decimals; the four intraday window
 * columns collapse into one cell that prints the day-over-day change in basis points with the
 * observation date, because a daily close cannot answer a 15m window and must not pretend to.
 *
 * The extras under it answer "which day is this number about?" before they are stated: the term
 * spread only while both legs describe one trading day (a difference between two days describes no
 * day), and the inflation expectation always with its own date, since it is its own series and can be
 * a day ahead — it was on 2026-10-15 (T10YIE 10-14, the yields 10-13).
 */

export function AssetStatusRow({ id, snapshot, text }: {
  id: CrossAssetId
  snapshot?: CrossAssetSnapshot
  text: Text
}): React.ReactElement {
  const resolveText = useProductTextKey()
  const timeZone = useShellTimeZone()
  const price = priceCellOf(snapshot, id)
  /**
   * 「最近收盘」的时刻：同一显示日只写 `HH:mm`，跨日补 `MM-dd HH:mm`（界面设计 2026-12-12 签字）。
   * 时刻口径与整窗一致——拿这张卡自己的 `analysisEnd` 当「今天」，不读宿主时钟，同一屏两次渲染不会变。
   * 格式化走平台那一份 `formatShellClock`（时区、hourCycle、跨日补日期只在那里定一次）。
   */
  const asOf = snapshot !== undefined && Number.isFinite(Date.parse(snapshot.analysisEnd)) ? new Date(snapshot.analysisEnd) : new Date()
  const lastCloseAt = price.source === 'last-closed' && price.at !== undefined ? formatShellClock(price.at, { timeZone, now: asOf }) : null
  return <tr data-status-row={id} data-connected="true" data-price-source={price.source}>
    <th scope="row"><RowName name={text.assets[id]} source={rowNameSource(id, text.assets[id], resolveText)}
      hint={<RowHint id={id} name={text.assets[id]} lines={text.statusReads[id] ? [text.statusReads[id]] : []} />} /></th>
    <td data-asset-price={id} data-price-source={price.source} data-last-closed-at={price.at}>
      {price.source === 'last-closed' ? livePriceText(price.text) : price.text}
      {lastCloseAt === null
        ? null
        : <small className="mi-cross-asset__last-close" data-last-close-mark>
            {fillLabelParams(resolveText(crossAssetTextKeys.lastCloseAsOf), { time: lastCloseAt })}
          </small>}
    </td>
    <WindowCells id={id} metrics={assetMetrics(snapshot, id)} text={text} />
  </tr>
}
/**
 * The Nasdaq 100 row, which has two admitted sources and therefore two things to say.
 *
 * The value is always the last bar that actually closed: the real index prints only inside the US
 * cash session, so outside it the last close *is* the current reading, and the row says 休市 beside
 * it. The proxy answers the row only when the real source has nothing at all, and it wears the 代理
 * label whenever it does — a tokenised perpetual is never shown as the standard index. When neither
 * leg has a bar the row says 未接入 and prints no number.
 */
export function IndexStatusRow({ snapshot, text, formatTime }: {
  snapshot?: CrossAssetSnapshot; text: Text; formatTime: (value: string, precision: 'second') => string
}): React.ReactElement {
  const source = snapshot?.indexSource ?? 'unavailable'
  const resolveText = useProductTextKey()
  // 链接永远指向指数本尊，所以读屏名用指数名：显示「QQQ」时代理只是替身，点过去看到的是纳斯达克
  // 100 本尊，读屏若照读「QQQ」就说错了去哪。
  const indexSource = rowNameSource('index', text.indexNames.real, resolveText)
  // Neither leg has a reading: the row states the gap in one cell, exactly like a macro row whose
  // series is not connected yet. It prints no figure and no window, because there is nothing to
  // compute either from — 未接入 is the honest answer, and it is not a number.
  if (source === 'unavailable') {
    return <tr data-status-row="index" data-connected="false" data-index-source="unavailable" data-market-state="unavailable"
      data-index-name={indexRowName(snapshot, text)}>
      <th scope="row"><RowName name={indexRowName(snapshot, text)} source={indexSource}
        hint={<RowHint id="index" name={indexRowName(snapshot, text)} lines={[text.statusReads.index]} />} /></th>
      <td colSpan={crossAssetWindows.length + 1} className="mi-cross-asset__not-connected"><span>{text.notConnected}</span><small>{text.notConnectedHint}</small></td>
    </tr>
  }
  const proxy = source === 'proxy'
  const quote = snapshot?.quotes?.index
  const lastClosed = snapshot?.lastClosed?.index ?? null
  const marketState = snapshot?.marketState?.index ?? 'open'
  // A live trade belongs to the proxy leg alone; the real index has none, so its newest value is the
  // last bar that closed.
  const live = proxy && quote && quote.state !== 'missing' && quote.price ? quote.price : undefined
  const value = live ?? lastClosed?.close
  return <tr data-status-row="index" data-connected="true" data-index-source={source} data-market-state={marketState}
    data-index-name={indexRowName(snapshot, text)}>
    <th scope="row">
      <RowName name={indexRowName(snapshot, text)} source={indexSource}
        hint={<RowHint id="index" name={indexRowName(snapshot, text)} lines={[text.statusReads.index]} />} />
      {proxy ? <em className="mi-cross-asset__synthetic" data-index-proxy="true" data-caveat="tokenized-index-proxy"
        aria-label={text.proxyCaveat}>{text.proxyTag}</em> : null}
      {marketState === 'closed' ? <em className="mi-cross-asset__synthetic" data-market-state-tag="closed"
        aria-label={text.marketClosedHint}>{text.marketClosed}</em> : null}
    </th>
    <td data-asset-price="index" data-last-closed-at={lastClosed?.at}>{value === undefined ? text.notConnected : livePriceText(value)}</td>
    <WindowCells id="index" metrics={assetMetrics(snapshot, 'index')} text={text} />
  </tr>
}

/**
 * 美元 / 黄金这两行：水平、四个窗口，以及行名旁那句「偏旧 · 截至 …」。
 *
 * 从面板抽出来的理由与这个文件原本存在的理由相同：面板顶到 500 行硬线。渲染一字未改。
 */
export function MacroStatusRow({ id, reading, text, formatTime, asOfMs }: {
  id: 'dxy' | 'gold'; reading?: MacroMarketSnapshotReading; text: Text
  formatTime: (value: string, precision: 'second') => string
  /** 快照自己的 asOf：判「这条读数比阈值旧」的时钟，不读宿主时间（否则同一屏两次渲染会不一致）。 */
  asOfMs?: number
}): React.ReactElement {
  // The live tick rides beside the collected level and never replaces it: the four window cells below
  // still come from stored points, and the freshness tag marks the 最新 cell as an unclosed value.
  const live = reading?.live
  const resolveText = useProductTextKey()
  /**
   * 「偏旧」只认仓里那一处阈值（`staleAfterMs`），不另开一个数：两个数早晚会漂成两种说法。
   * 被供应商永久拒绝时换整句——「套餐不提供」是原因，不是另一种新鲜度（界面设计 2026-11-16）。
   */
  const stale = macroReadingStale(reading, asOfMs)
  const age = stale && reading !== undefined
    ? fillLabelParams(
        resolveText(crossAssetTextKeys.staleAsOf),
        { time: formatTime(new Date(reading.atMs).toISOString(), 'second') }
      )
    : undefined
  return <tr data-status-row={id} data-connected="true">
    <th scope="row">
      {/* 名字 + ⓘ 是一组、不换行；标签（合成/实时）跟在后面，窄列时它们各自换行，图标不离开名字。 */}
      <RowName name={text.assetLabels[id]} source={rowNameSource(id, text.assetLabels[id], resolveText)}
        hint={<RowHint id={id} name={text.assetLabels[id]}
        lines={[
          ...(text.statusReads[id] ? [text.statusReads[id]] : []),
          ...(age === undefined ? [] : [age]),
          /* 实时价来自未闭合的流，四个窗口仍按已闭合 K 线算——这句话住进行名旁的 ⓘ（用户 2026-11-25：
             「黄金下面那个实时 tag 给我去掉」）。停更那档仍挂 pill：那是提醒，不是噪声。 */
          ...(live === undefined ? [] : [fillLabelParams(
            resolveText('pages.intelligence.portal.dashboard.crossAsset.liveHint'),
            { time: formatTime(new Date(live.atMs).toISOString(), 'second') }
          )]),
          ...(reading?.synthetic ? [text.syntheticCaveat] : [])
        ]} />} />
      {/* 合成这件事不再挂 pill（用户 2026-11-25）：那句话住进行名旁的 ⓘ，和这一行的其它说明同一处。 */}
      {/* 停更/不可用那两档仍挂 pill（那是提醒）；「实时」这一档不挂，原因在行名旁的 ⓘ 里。 */}
      {live && live.state !== 'live' ? <LiveBadge state={live.state} tick={live} formatTime={formatTime} text={text} /> : null}
    </th>
    <td data-asset-price={id}>{live ? livePriceText(live.price) : levelText(reading)}</td>
    <WindowCells id={id} metrics={macroMetrics(reading)} text={text} />
  </tr>
}

/**
 * 供应商不再提供这个品种：**整行盖住**，只留一句状态。
 *
 * 与「格关了 / 读不到」同一套遮罩样式（用户 2026-11-16：源不能用就像关格一样挡住，不要说明文字）。
 * 抽到行组件模块只为控面板体积，渲染一字未改。
 */
export function SourceUnavailableRow({ id, label, windows, statusText }: Readonly<{
  id: MacroDriverId; label: string; windows: number; statusText: string
}>): React.ReactElement {
  return <tr aria-disabled="true" data-source-state="unreadable" data-status-row={id}>
    <th scope="row"><span>{label}</span></th>
    <td className="mi-cross-asset__state-cell" colSpan={1 + windows}>
      <span className="mi-source-state" data-state="unreadable">
        <TriangleAlert aria-hidden="true" className="mi-source-state__icon" size={14} />
        {statusText}
      </span>
    </td>
  </tr>
}
