import { Button } from 'antd'

import { helpTrigger } from '@platform/ui/components/popover'
import { LoadingState } from '@platform/ui/components/loading'

import { CircleSlash, TriangleAlert } from 'lucide-react'

import { capitalRowSourceUrl } from './capitalRowSource'
import { etfFlowPolicy } from '../../../../contracts/etfFlows'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { DASH_CELLS, DashEtfRow, SkeletonEtfRow, type UnavailableNotice } from './capitalUnavailable'
import type { DashboardCapitalConditionsState, DashboardEtfFlowAsset, DashboardEtfMissingReason, DashboardEtfReading } from './capitalConditionsModel'
import type { SourceCellOff } from '../shared/sourceCellOff'

type DashboardCapitalCellOff = SourceCellOff

/**
 * 盘中读数那**一句话**（用户 2026-11-28：「描述性的，给我收到 icon hover 里面去」）。
 *
 * 抽成纯函数是为了能直接钉住它：浮层内容不进静态 markup，用渲染结果断不了这句；
 * 而它是这张表里唯一一处「数在浮层里」的文字，措辞与基数（昨日结算）都必须被守住。
 */

/**
 * 资金面卡的两张表（稳定币 / ETF），以及它们在三种缺失下的画法。
 *
 * 抽出来是因为 `CapitalConditionsPanel.tsx` 贴 500 行门禁：卡片本体管判定与布局，表格的画法归这里。
 *
 * 三种缺失**三种表示，不许混**（用户 2026-11-11）：
 * - 源未启用（读者自己关的，确实没有）→ **每一格横杠 `—`**，一个旧读数都不留；
 * - 读不到（拿不到）→ **留空** + 表头下第一行一句状态词；
 * - 空（源答了、答案就是零）→ 不在表里冒充，走卡片的空态。
 */

export type CapitalTableText = Readonly<{
  asset: string
  change1d: string
  change7d: string
  change30d: string
  totalSupply: string
  stablecoin: string
  btc: string
  eth: string
  latest: string
  windowDays: string
  /** 窗口不完整时格子里那句「不足 N 天」。 */
  cumulativeShortfall: string
  /** 同一格的说明：累到哪一天、读到几天、为什么不给数（`{days}` / `{covered}`）。 */
  cumulativeShortfallDetail: string
  streakColumn: string
  /** 「总供给」这一列的来源说明（只进表头 ⓘ）。 */
  totalSupplySourceNote: string
  streakDays: string
  streakDaySingle: string
  shortFlowDirections: Record<'inflow' | 'outflow' | 'zero', string>
  etfUnknown: string
  etfMissingSourceUnreadable: string
  etfMissingAssetMissing: string
  etfMissingValueMissing: string
  etfComparisonUnaligned: string
  etfComparisonLagging: string
  /** 行名外链的读屏名模板（`{name}` 是行名本身）：读屏要听得出**去哪**。 */
  rowSourceLinkAria: string
  /** 盘中那一行的行名：`{day}` 是哪天（例如「11-29 盘中」）。 */
  todayRowName: string
}>

/**
 * 表头下面那一行：一句状态 + **可选**一颗动作。
 *
 * - 整卡读不到 → 带动作（这一支卡里没有别的动作可给）；
 * - 某一格没启用 → **不带动作**：这张卡的补数据动作在标题行右侧，同一件事不给第二颗按钮。
 */
export type StatusRowNotice = Readonly<{ sentence: string; action?: Readonly<{ label: string; run: () => void }> }>

export type AvailableState = Extract<DashboardCapitalConditionsState, { state: 'available' }>

function flowDirection(value: string): 'inflow' | 'outflow' | 'zero' {
  return value.startsWith('+') ? 'inflow' : value.startsWith('-') ? 'outflow' : 'zero'
}

export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => String(values[key] ?? ''))
}

export function StablecoinTable({ state, text, notice, cellOff, waiting = false }: Readonly<{
  state?: AvailableState
  text: CapitalTableText
  notice?: StatusRowNotice
  /** 这一格没启用：表留着，词写在这一行的数据列里（行内状态词，不整表换块）。 */
  cellOff?: DashboardCapitalCellOff
  /** 这一次读还在路上：表头与行名照旧，数据格留空，只在表里说一句在等（不是失败）。 */
  waiting?: boolean
}>): React.ReactElement {
  const dataText = useProductTextKey() as (key: string) => string
  /**
   * 用户 2026-11-25：三格与总供给全部来自**同一条逐日序列**（全部美元稳定币、完整 UTC 日）。
   * 序列不够长的窗口显示「数据不足」——不拿少的几天凑，也不退回源端的日/周/月锚点。
   */
  const series = state?.stablecoinSeries
  /** 盘中总供给（已格式化）；源端拿不到就没有，那一行整条不画。 */
  const todayTotalUsd = state?.todayTotalUsd
  /** 盘中数属于哪一天：采集时刻的 UTC 日（读者看到的「今天」就是它）。 */
  const todayDay = state?.observedAt.slice(0, 10)
  const windowOf = (days: 1 | 7 | 30) => series?.windows.find((window) => window.days === days)
  const insufficient = dataText('pages.intelligence.portal.dashboard.capitalConditions.stablecoinInsufficient')
  const column = (days: 1 | 7 | 30): React.ReactElement => {
    const window = windowOf(days)
    if (state === undefined) return <td />
    return window === undefined
      ? <td data-window-insufficient="true">{insufficient}</td>
      : <td data-flow-direction={flowDirection(window.flow)}>
        {/* 主数字与「较前值」分两行（用户 2026-11-28：四格挤在一起）：一行只放一个数，
            窄容器里也不会把金额、括号和百分比压成一团。 */}
        <span className="mi-capital-conditions__flow-main">{window.flow}</span>
        <span className="mi-capital-conditions__pct">{window.percent}</span>
      </td>
  }
  // 状态行只有一处：这一格没启用（**没有动作**，动作在标题行）> 整卡读不到（带动作）。
  const statusRow: Readonly<{ kind: 'cell-off' | 'unavailable'; tone: 'disabled' | 'unreadable'; sentence: string; action?: Readonly<{ label: string; run: () => void }> }> | undefined =
    cellOff === undefined
      ? notice === undefined ? undefined : { kind: 'unavailable', tone: 'unreadable', sentence: notice.sentence, action: notice.action }
      : { kind: 'cell-off', tone: 'disabled', sentence: format(dataText('pages.intelligence.portal.data.sourcesNotEnabledWithSource'), { source: cellOff.sourceLabel }) }
  /**
   * 表头只写窗口名（1D / 7D / 30D）。百分比是**那一格的数**，不是列名的一部分——
   * 挂在表头上读者会以为「1D」这一列自带 −0.10%（用户 2026-11-28：「表头都要换，应该要更合理一点」）。
   */
  const head = (label: string): React.ReactElement => <th scope="col">{label}</th>
  return <table className="mi-capital-conditions__etf-table mi-capital-conditions__stable-table">
    <colgroup>
      <col className="mi-capital-conditions__etf-col-asset" />
      <col span={3} />
      <col className="mi-capital-conditions__etf-col-supply" />
    </colgroup>
    <thead><tr>
      <th scope="col">{text.asset}</th>
      {head(text.change1d)}
      {head(text.change7d)}
      {head(text.change30d)}
      {/* 「总供给」是绝对值：公开 API 的汇总与官网首页那个总数不是同一份（差几个十亿美元）。
          这句话只进 ⓘ——用户 2026-11-29：「对，用一个 icon」。 */}
      <th scope="col">{text.totalSupply}{helpTrigger({ text: text.totalSupplySourceNote })}</th>
    </tr></thead>
    <tbody>
      {/* 在等：这一块的行还没回来，只在表里说这一句。不挂动作（唯一的动作在卡头右槽），
          也不写成「暂时读不到」——那是失败，两种状态不许共用一句话。 */}
      {waiting && cellOff === undefined
        ? <tr className="mi-capital-conditions__status-row" data-status-row="waiting">
            <td colSpan={5}>
              <div className="mi-capital-conditions__status-inline">
                <LoadingState layout="inline" size="sm" label={dataText('pages.intelligence.portal.dashboard.capitalConditions.waiting')} />
              </div>
            </td>
          </tr>
        : null}
      {/* 状态行：表头下面的第一行、跨全部数据列。行名与表头一个字不改。
          句子照实说**是哪一格 / 哪一个源**（`cellOffLabel` 给的素材），别再让读者只看到一根横杠。 */}
      {statusRow === undefined
        ? null
        : <tr className="mi-capital-conditions__status-row" data-status-row={statusRow.kind}>
          <td colSpan={5}>
            <div className="mi-capital-conditions__status-inline">
              <span className="mi-source-state" data-state={statusRow.tone}>
                {statusRow.tone === 'unreadable'
                  ? <TriangleAlert aria-hidden="true" className="mi-source-state__icon" size={14} />
                  : <CircleSlash aria-hidden="true" className="mi-source-state__icon" size={14} />}
                <span>{statusRow.sentence}</span>
              </span>
              {statusRow.action ? <Button onClick={statusRow.action.run} size="small">{statusRow.action.label}</Button> : null}
            </div>
          </td>
        </tr>}
      <tr data-cell-off={cellOff === undefined ? undefined : 'stablecoin'}>
        <th scope="row">
          {/* 行名只说「稳定币」：范围不在名字后面重复（用户 2026-11-26）。图下/表内那行口径说明
              也按同一条要求整块删掉了，范围只由列头与这一格的行名承担。 */}
          <span className="mi-capital-conditions__asset-name">
            <a className="mi-capital-conditions__asset-link" href={capitalRowSourceUrl('stablecoin')}
              target="_blank" rel="noreferrer" data-row-source="stablecoin"
              aria-label={format(text.rowSourceLinkAria, { name: text.stablecoin })}>
              {text.stablecoin}
            </a>
          </span>
          {/* 这行数截到哪一天：与图上最后一根柱同一个日期（序列的最后一天）。 */}
          {series === undefined ? null : <span className="mi-capital-conditions__etf-row-as-of">{format(dataText('pages.intelligence.portal.dashboard.capitalConditions.rowAsOf'), { day: series.asOfDay.slice(5) })}</span>}

        </th>
        {cellOff
          // 源未启用 = **确实没有**（读者自己关的）→ 每一格画横杠；旧读数一个都不许留。
          ? DASH_CELLS.map((key) => <td key={key} data-cell-dash="true">—</td>)
          : <>
              {column(1)}
              {column(7)}
              {column(30)}
              <td className="mi-capital-conditions__stable-supply">{series === undefined ? null : series.totalUsd}</td>
            </>}
      </tr>
      {/* 盘中那一行（用户 2026-11-29：「流入了 1314.4M」对不上总供给，就是因为今天的绝对数没露出来）：
          行名带日期，中间三列**合并留空**（那三格是「不适用」，不是「没有」——本表的 `—` 已经有
          「源未启用＝确实没有」的意思，不借它），值进总供给列，与上面那格上下对齐、直接可比。 */}
      {todayTotalUsd === undefined || todayDay === undefined
        ? null
        : <tr data-live-row>
          <th scope="row">{format(text.todayRowName, { day: todayDay.slice(5) })}</th>
          <td colSpan={3} className="mi-capital-conditions__live-gap" aria-hidden="true" />
          <td className="mi-capital-conditions__stable-supply" data-live-supply>{todayTotalUsd}</td>
        </tr>}
    </tbody>
  </table>
}


/** One row per asset, one column per horizon: no label repeats inside the body. */
/**
 * ETF 两行：**每一支各说各的**。一支有值就照常显示数字（0 就是 0，不许拿另一支补），
 * 另一支显示「未知」+ 具体原因；两支都读不到才整块换成错误态。
 * 窗口不等长只让**对比列**不可比，不把两份数字一起撤掉（「ETH 晚一天整份作废」就是这么来的）。
 */
/**
 * 一格的「没启用」：**行内一句 + 一颗动作**，用共享类 `mi-source-state`
 * （规范 `2026-11-11-source-availability-styles.md`；行级/格级就长这样）。
 *
 * 不用错误色——它不是故障，是读者要动手的事；读不到不在这一支（由读数自己说）。
 */
export function CellSourceWord({ availability }: Readonly<{ availability: DashboardCapitalCellOff }>): React.ReactElement {
  const dataText = useProductTextKey() as (key: string) => string
  return <span className="mi-source-state" data-state="disabled">
    <CircleSlash aria-hidden="true" className="mi-source-state__icon" size={14} />
    <span>{format(dataText('pages.intelligence.portal.data.sourcesNotEnabledWithSource'), { source: availability.sourceLabel })}</span>
  </span>
}

export function EtfTable({ reading, text, onRetry, skeleton = false, cellOff, waiting = false }: {
  reading?: DashboardEtfReading
  text: CapitalTableText
  onRetry?: () => void
  /** 整卡读不到：表头、列名、行名照常，数据格留空（不写「未知」、不铺状态词）。 */
  skeleton?: boolean
  /** 这一格没启用：表留着，词写在表里那一行（与读不到同一摆法）。 */
  cellOff?: DashboardCapitalCellOff
  /** 这一次读还在路上：表头与两支行名照旧，只加一句在等（不是失败）。 */
  waiting?: boolean
}): React.ReactElement {
  const unreadable = reading === undefined || reading.state === 'unreadable'
  const span = 2 + etfFlowPolicy.cumulativeWindows.length
  // hook 必须在组件顶层无条件调用：`unreadable` 那一支只是用到它的结果，不在分支里调。
  const dataText = useProductTextKey() as (key: string) => string
  return <>
  <table className="mi-capital-conditions__etf-table">
    <colgroup>
      <col className="mi-capital-conditions__etf-col-asset" />
      <col span={3} />
      <col className="mi-capital-conditions__etf-col-streak" />
    </colgroup>
    <thead><tr>
      <th scope="col">{text.asset}</th>
      <th scope="col">{text.latest}</th>
      {/* 列名保持干净：不完整写在格子里（「不足 N 天」），不在列头加后缀。 */}
      {etfFlowPolicy.cumulativeWindows.map((days) => <th scope="col" key={days}>{format(text.windowDays, { days })}</th>)}
      <th scope="col">{text.streakColumn}</th>
    </tr></thead>
    <tbody>
      {waiting && cellOff === undefined
        ? <tr className="mi-capital-conditions__status-row" data-status-row="waiting">
            <td colSpan={span}>
              <div className="mi-capital-conditions__status-inline">
                <LoadingState layout="inline" size="sm" label={dataText('pages.intelligence.portal.dashboard.capitalConditions.waiting')} />
              </div>
            </td>
          </tr>
        : null}
      {cellOff === undefined
        ? null
        : <tr className="mi-capital-conditions__status-row" data-status-row="cell-off">
          <td colSpan={span}>
            <div className="mi-capital-conditions__status-inline">
              <span className="mi-source-state" data-state="disabled">
                <CircleSlash aria-hidden="true" className="mi-source-state__icon" size={14} />
                <span>{format(dataText('pages.intelligence.portal.data.sourcesNotEnabledWithSource'), { source: cellOff.sourceLabel })}</span>
              </span>
            </div>
          </td>
        </tr>}
      {waiting && cellOff === undefined
        ? <>
            <SkeletonEtfRow label={text.btc} series="btc" span={span} />
            <SkeletonEtfRow label={text.eth} series="eth" span={span} />
          </>
        : cellOff
          // 源未启用：这一格的两行**都画横杠**，旧读数一个都不许留（关掉的源不许继续报数）。
          ? <>
              <DashEtfRow label={text.btc} series="btc" span={span} />
              <DashEtfRow label={text.eth} series="eth" span={span} />
            </>
          : skeleton
            ? <>
                <SkeletonEtfRow label={text.btc} series="btc" span={span} />
                <SkeletonEtfRow label={text.eth} series="eth" span={span} />
              </>
            : unreadable
              // 读不到 = **拿不到**：留空 + 一句行内状态词（不画横杠——那是「确实没有」）。
              ? <tr data-etf-unavailable="true"><td className="mi-capital-conditions__etf-unavailable" colSpan={span}>
                  <span className="mi-source-state" data-state="unreadable">
                    <TriangleAlert aria-hidden="true" className="mi-source-state__icon" size={14} />
                    <span>{dataText('pages.intelligence.portal.data.temporarilyUnavailable')}</span>
                  </span>
                </td></tr>
              : <>
                <EtfRow asset={reading.btc} label={text.btc} missing={reading.missing?.btc} text={text} />
                <EtfRow asset={reading.eth} label={text.eth} missing={reading.missing?.eth} text={text} />
              </>}
    </tbody>
  </table>
  {/* 对比列单独说：不可比，且只在有 `laggingDays` 时念出落后几个交易日。 */}
  {!unreadable && reading.comparison.state === 'unaligned'
    ? <p className="mi-capital-conditions__etf-comparison" data-etf-comparison="unaligned">
        {text.etfComparisonUnaligned}
        {/* 只有「最新交易日不同」那一支带得出落后几个交易日；另一支没有这个数就不念。 */}
        {'laggingDays' in reading.comparison
          ? ` · ${format(text.etfComparisonLagging, { days: reading.comparison.laggingDays })}`
          : null}
      </p>
    : null}
  </>
}

/**
 * 行名的外链（用户 2026-11-27）：三条行名各指一个来源页，点击由主窗 `setWindowOpenHandler` 交给宿主
 * `openExternal`——不在这里 `window.open`、也不在本窗口里跳转。
 *
 * 读屏名要说出目的地（「链接 BTC ETF」不说明去哪），可见文字仍是行名本身、不加图标也不加后缀：
 * 用户刚因为这排字加戏发过火，这里只加「能点」，不加新的可见内容。
 */
function rowNameLink(source: 'btc' | 'eth', label: string, text: CapitalTableText): React.ReactElement {
  return <a className="mi-capital-conditions__asset-link" href={capitalRowSourceUrl(source)}
    target="_blank" rel="noreferrer" data-row-source={source}
    aria-label={format(text.rowSourceLinkAria, { name: label })}>
    <i className="mi-capital-conditions__asset-dot" data-series={source} aria-hidden="true" />{label}
  </a>
}

function EtfRow({ asset, label, missing, text }: {
  asset?: DashboardEtfFlowAsset
  label: string
  /** 这一支读不到时由模型给的原因；有 `asset` 就用它。 */
  missing?: DashboardEtfMissingReason
  text: CapitalTableText
}): React.ReactElement {
  const dataText = useProductTextKey() as (key: string) => string
  // 这一支没值：说「未知」并给原因，**不补 0、不拿另一支顶**。
  if (asset === undefined) {
    return <tr data-etf-missing={missing ?? 'asset-missing'}>
      <th scope="row">{rowNameLink(label === text.eth ? 'eth' : 'btc', label, text)}</th>
      <td className="mi-capital-conditions__etf-unknown" colSpan={1 + etfFlowPolicy.cumulativeWindows.length + 1}>
        {text.etfUnknown} · {missingReasonText(missing, text)}
      </td>
    </tr>
  }
  const latest = asset.rows.at(-1)
  /**
   * 「这行数是截到哪一天的」写在**行名下面**（界面设计 2026-11-17 定的形态）：
   * 它是整行的 as-of（5 日/20 日/连续都以它结尾），不是「最新」那一格自己的；
   * 而且行名这列没有 `data-flow-direction`，日期天生不会跟着红绿变色。
   *
   * 交易日就是日历日，按 ISO 键取月-日：**不许走 `formatShellInstant`**——那是瞬时格式化器，
   * 会按读者时区换算，美西读者会看到前一天。
   */
  const asOf = latest
    ? format(dataText('pages.intelligence.portal.dashboard.capitalConditions.rowAsOf'), { day: latest.tradingDate.slice(5) })
    : undefined
  const days = latest ? consecutiveDirectionDays(asset.rows, latest.direction) : 0
  /**
   * 连续那一列分**两行**：方向一行、天数一行（用户 2026-11-20：「英语版 streak 太长了，和前面挤一起，
   * 能不能换行」）。英文 Outflow · 3 trading days 在 20% 列宽下会压到 20 日那一列，两行后每行都短。
   */
  const streakFlow = latest && days > 0 ? text.shortFlowDirections[latest.direction] : undefined
  const streakDays = latest && days > 0
    ? format(days === 1 ? text.streakDaySingle : text.streakDays, { count: days })
    : undefined
  return <tr>
    <th scope="row">
      {rowNameLink(asset.asset === 'ETH' ? 'eth' : 'btc', label, text)}
      {asOf === undefined ? null : <span className="mi-capital-conditions__etf-row-as-of">{asOf}</span>}
    </th>
    <td data-flow-direction={flowDirection(asset.latestNetFlowUsd)}>{asset.latestNetFlowUsd}</td>
    {asset.cumulative.map((window) => window.complete && window.netFlowUsd !== undefined
      // 完整才出数：跨缺口的求和不是一个可以读的数字。
      ? <td key={window.windowDays} data-flow-direction={flowDirection(window.netFlowUsd)}>{window.netFlowUsd}</td>
      : <td
          className="mi-capital-conditions__etf-short"
          data-etf-window="incomplete"
          key={window.windowDays}
          // 说清读到几天、为什么不给数：一格一句，按格算，不是按卡算。
          title={format(text.cumulativeShortfallDetail, { days: window.windowDays, covered: window.coveredDays })}>
          <span className="mi-capital-conditions__coverage">{format(text.cumulativeShortfall, { days: window.windowDays })}</span>
        </td>)}
    <td className="mi-capital-conditions__streak" data-flow-direction={latest?.direction}>
      {streakFlow === undefined ? null : <span className="mi-capital-conditions__streak-line">{streakFlow}</span>}
      {streakDays === undefined ? null : <span className="mi-capital-conditions__streak-line">{streakDays}</span>}
    </td>
  </tr>
}

function missingReasonText(reason: DashboardEtfMissingReason | undefined, text: CapitalTableText): string {
  switch (reason) {
    case 'source-unreadable': return text.etfMissingSourceUnreadable
    case 'value-missing': return text.etfMissingValueMissing
    default: return text.etfMissingAssetMissing
  }
}

function consecutiveDirectionDays(rows: readonly { direction: 'inflow' | 'outflow' | 'zero' }[], direction: 'inflow' | 'outflow' | 'zero'): number {
  let days = 0
  for (let index = rows.length - 1; index >= 0 && rows[index]?.direction === direction; index -= 1) days += 1
  return days
}

/**
 * The chart, the info bubble and the daily table. All of them read the same
 * `flowHistory.rows` handed down by the projection — the seven-day window is cut once, in the
 * model — and the table's trigger sits in the title row while its panel hangs off this section's
 * bottom edge, so opening it moves nothing in the card.
 */
