import { useEffect, useRef, useState } from 'react'

import { Button } from 'antd'
import { CircleSlash, Info, TriangleAlert } from 'lucide-react'

import { etfFlowPolicy } from '../contracts/etfFlows'
import { CardStatusLight, type CardStatusLightTone } from '@platform/ui/components/card-status-light'
import { IconButton } from '@platform/ui/components/icon-button'
import { Popover, helpTrigger } from '@platform/ui/components/popover'

import { LoadingState } from '@platform/ui/components/loading'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { STATE_VIEW_ACTION_KEYS, StateView, useStateViewText } from '@platform/ui/components/state'
import { CapitalFlowChart } from './CapitalFlowChart'
import { CapitalLeadConditionsBlock } from './CapitalLeadConditionsBlock'
import type { CapitalLeadGroups } from './capitalLeadReadings'
import { CapitalFlowDialog } from './CapitalFlowDialog'
import { CapitalFlowLegend } from './CapitalFlowLegend'
import { useFundsLedgerChrome, useFundsLedgerText } from './FundsLedgerUiContext'
import { useFundsLedgerCardText } from '../i18n'
import type { SourceCellOff } from './ports'
import {
  type DashboardCapitalConditionsState,
  type DashboardCapitalConditionsUnavailableReason,
  type DashboardEtfFlowAsset,
  type DashboardEtfMissingReason,
  type DashboardEtfReading
} from './capitalConditionsModel'
import { capitalCardBlocks, capitalCardStatusTone } from './capitalCardStatusTone'
import { EtfFlowAnomalyChip, EtfFlowAnomalySignalDetailDialog, type EtfSignalText } from './EtfFlowAnomalySignal'
import { SkeletonEtfRow, unavailableNotice } from './capitalUnavailable'
import type { FlowChartRow } from './capitalFlowRows'
import type { StatusRowNotice } from './capitalTables'
import { CellSourceWord, EtfTable, StablecoinTable, format, type CapitalTableText } from './capitalTables'
import './capitalConditions.css'

type Text = {
  title: string
  /** 逐块行内等待语：一块还在读时只在这一块里说这一句。 */
  waiting: string
  /** The card's own empty sentence, rendered through the platform reason slot (contract §17). */
  empty: string
  /** 形状/版本不符时读者唯一能做的动作（完全退出后重开）；这一种不给重试按钮。 */
  contractMismatch: string
  stablecoin: string
  asset: string
  totalSupply: string
  change1d: string
  change7d: string
  change30d: string
  latest: string
  windowDays: string
  cumulativeShortfall: string
  cumulativeShortfallDetail: string
  streakColumn: string
  /** 「总供给」这一列的来源说明（只进表头 ⓘ）。 */
  totalSupplySourceNote: string
  streakDays: string
  streakDaySingle: string
  /** 行名外链的读屏名模板（`{name}` 是行名本身）：读屏要听得出点开去哪。 */
  rowSourceLinkAria: string
  /** 盘中那一行的行名模板（`{day}` 是哪天）。 */
  todayRowName: string
  /** 「盘中 · 未定稿」：图的提示与图例用。 */
  liveMark: string
  /** 图例第四项，只在这个窗口里真有盘中柱时出现。 */
  /** 刻度上的短词（`11-28 盘中`）。 */
  liveShort: string
  etfFlow: string
  chartWindow: string
  /** 窗口那句的说明：今天没读数时为什么图上没有今天（只进浮层，不进正文）。 */
  chartWindowHelp: string
  infoAria: string
  chartScopeNoteEtf: string
  columnScopeNote: string
  dailyUnits: string
  dailyFundsShort: string
  fundsColumn: string
  btc: string
  eth: string
  etfScope: string
  /** 某支读不到时：中文「未知」+ 三条原因各一句人话（原因闭集在模型里）。 */
  etfUnknown: string
  etfMissingSourceUnreadable: string
  etfMissingAssetMissing: string
  etfMissingValueMissing: string
  /** 对比列单独说：两支窗口不等长不可比；只有 `laggingDays` 存在时才念落后几天。 */
  etfComparisonUnaligned: string
  etfComparisonLagging: string
  expandDaily: string
  dailyCaption: string
  dateColumn: string
  flowNotEnoughDays: string
  flowNoDays: string
  a11yNoFlow: string
  a11yLabel: string
  flowDirections: Record<'inflow' | 'outflow' | 'zero', string>
  shortFlowDirections: Record<'inflow' | 'outflow' | 'zero', string>
  refresh: string
  refreshFailed: string
  /** The last readings that did read, kept after a failed re-read. */
  staleRead: string
} & ({ a11yAmountYi: string; a11yAmountWan: string } | { a11yAmountMillion: string }) & EtfSignalText

type AvailableState = Extract<DashboardCapitalConditionsState, { state: 'available' }>

/**
 * 右列那一块的**唯一判定**：卡头（分区标题 / 窗口 / 日表入口）与正文（图例 / 图 / 状态词）
 * 都读这一个结果，不再各判一次。四态就是这里的四个 `kind`：
 * `skeleton`（整卡读不到）、`cell-off`（这一格没启用）、`unreadable`（这一次没读到）、
 * `available`（有数据）；窗口不够是 `not-yet`，同属「没图可画」。
 */
type CapitalFlowView =
  | { kind: 'skeleton' }
  /** 这一次读还在路上：块里说一句在等，不画失败，也不占整卡。 */
  | { kind: 'waiting' }
  | { kind: 'cell-off'; cellOff: DashboardCapitalCellOff }
  | { kind: 'unreadable' }
  | { kind: 'not-yet'; availableDays: number }
  | { kind: 'available'; rows: readonly FlowChartRow[] }

function flowViewOf(state: AvailableState, availability?: DashboardCapitalCellAvailability): CapitalFlowView {
  if (availability?.etf !== undefined) return { kind: 'cell-off', cellOff: availability.etf }
  // "The sources did not answer" stays an error with a retry; "they answered with too few days"
  // is a not-yet with the count, so the two never share a sentence.
  if (state.etfReading.state === 'unreadable' || state.flowHistory === undefined) return { kind: 'unreadable' }
  if (state.flowHistory.state === 'not-yet') return { kind: 'not-yet', availableDays: state.flowHistory.availableDays }
  return { kind: 'available', rows: state.flowHistory.rows }
}

/**
 * 一格（稳定币 / ETF）**没启用**。就这一种，不给它编第二种。
 *
 * 为什么不收「没配置」：这两格的源写死在 `DASHBOARD_SOURCE_MODULES`（`稳定币 → defillama-stablecoins`、
 * `ETF → 0xrouter-aggregate-provider`），读者没有任何动作能让一格「没有源」——
 * `cellSourceChoices(...).length === 0` 在真机上恒不成立，`decideCellRead` 的四种结局里也没有这一支。
 * 画一个永远到不了的状态，读者迟早会看到一句解释不了自己的话（「没配置」那张卡上的同一个错法）。
 *
 * 「读不到」也不在这里：它由读数自己说（`EtfTable` / `EtfFlow` 的行内重试）。
 *
 * 动作跟状态放在一起，不另设一个可选的 `onOpenSources`：说得出这一态，就必须说得出读者该去哪。
 * 这张卡是**多行多值卡**：两格能分别判断，所以逐格标（共享行内状态 `mi-source-state`），
 * **不叠整卡状态面**——同一张卡只许一种形态（界面设计 2026-11-11 §二）。
 */
export type DashboardCapitalCellOff = SourceCellOff

/** 两格各一份；缺键 = 这一格没问题，照旧画读数。 */
export type DashboardCapitalCellAvailability = Readonly<{
  stablecoin?: DashboardCapitalCellOff
  etf?: DashboardCapitalCellOff
}>

export function CapitalConditionsPanel({ state, text: providedText, onRefresh, refreshing = false, refreshFailed = false, cellAvailability, leadGroups, leadStory }: Readonly<{
  state: DashboardCapitalConditionsState
  /** 卡片文案；省略时用包内 `../i18n` 的两语表（T1 后默认解析；产品挂载仍可传 productText 覆盖）。 */
  text?: Text
  /** 卡底「外部资金条件」：四条日频读数（用户 2026-12-13 方案 C）。缺席时这一块不画。 */
  leadGroups?: CapitalLeadGroups
  /** 分析输出里那句「钱紧/钱松」：字段有就画，没有整行不出现。 */
  leadStory?: string
  /** Re-collect when the host can, otherwise re-read the stored snapshot. Always a real action. */
  onRefresh: () => void
  refreshing?: boolean
  refreshFailed?: boolean
  /**
   * 逐格的「没启用」由宿主给（来源配置属于宿主，卡片不自己推断）。缺键 = 按读数画。
   */
  cellAvailability?: DashboardCapitalCellAvailability
}>): React.ReactElement {
  const fallbackText = useFundsLedgerCardText() as unknown as Text
  const text = providedText ?? fallbackText
  const dataText = useFundsLedgerText() as (key: string) => string
  // 「重启应用」这颗按钮的文字取平台闭集里那一句（与 `StateView` 的 needs-restart 同一个词），不另造。
  const restartLabel = useStateViewText()(STATE_VIEW_ACTION_KEYS.restart_app)
  // 整卡读不到那一行：句子 + 一颗动作（这一支卡里没有别处给动作）。
  const noticeOf = (
    reason: DashboardCapitalConditionsUnavailableReason,
    t: Text,
    resolveText: (key: string) => string,
    restart: string,
    refresh: () => void
  ): StatusRowNotice => {
    const notice = unavailableNotice(reason, t, resolveText, restart, refresh)
    return { sentence: notice.sentence, action: { label: notice.action, run: notice.onAction } }
  }
  // 状态与信号并列：牌子上是「有没有这条信号」，这一句回答「这次分析到哪一步」。
  // 服务侧的分析状态在装配处映射成徽章：句子层只认徽章，三张码表仍由它选。
  const chrome = useFundsLedgerChrome()
  const analysisSentence = chrome.signalAnalysisSentence(
    state.state === 'available' ? state.etfSignalAnalysis : undefined
  )
  const alertChip = state.state === 'available' && state.etfSignal?.state === 'alert' ? state.etfSignal : undefined
  // 解释走「点开可关」的弹层；入口就是牌子本身，关掉焦点要回到它，读者不能掉回页面顶部。
  const [detailOpen, setDetailOpen] = useState(false)
  const chipTrigger = useRef<HTMLButtonElement>(null)
  const closeDetail = (): void => {
    setDetailOpen(false)
    chipTrigger.current?.focus()
  }
  // 命中消失时把弹层一起关掉：故事已经不成立，留着一段讲它的文字就是旧真相。
  useEffect(() => { if (!alertChip) setDetailOpen(false) }, [alertChip])
  // 日表弹窗的开合放在卡片层：动作在卡头右格、弹窗在正文之外，状态只能是它俩的公共父级。
  const [dailyOpen, setDailyOpen] = useState(false)
  // 弹窗归位：右列掉出「有数据」时把开合状态一起放下，回来时不会自己弹开。
  // （判定是纯函数，这里只取 kind，正文那一处再取完整结果。）
  const flowKind = state.state === 'available' ? flowViewOf(state, cellAvailability).kind : undefined
  useEffect(() => { if (flowKind !== 'available') setDailyOpen(false) }, [flowKind])
  // 警告灯四档（用户 2026-12-09）：整卡没读到时是 `bad`；还在读/确实还没有数据时没有可判断的东西 → `muted`；
  // 有数据态交给纯函数（三块状态 → 一档，判据只此一处）。
  // 请求在飞一律 loading（用户 2026-12-14「如果是还在读，那应该 loading 啊」）：首读，或从错误态
  // 点了「再试一次」、宿主还在重新采集（`refreshing`）。有数据时的刷新不走这一支——读数留在屏上，
  // 失败才标「这是上一次的读数」，撤数据是另一类事故。
  const requestInFlight = state.state === 'loading' || (refreshing && state.state === 'unavailable')
  const tone: CardStatusLightTone = requestInFlight || state.state === 'empty'
    ? 'muted'
    : state.state === 'unavailable'
      ? 'bad'
      : capitalCardStatusTone(capitalCardBlocks(state, cellAvailability))
  // The module rule's chip sits beside the title, at most one per card. It is drawn only
  // when the rule had something to say; a quiet card renders no element at all.
  // ETF 那一格没启用时牌子也不画：它是那一格的读数产物，格子关着还报规则就是在说旧话。
  const chip = state.state === 'available' && state.etfSignal && state.etfSignal.state !== 'hidden' && !cellAvailability?.etf
    ? <EtfFlowAnomalyChip chip={state.etfSignal} text={text} onRetry={onRefresh}
        onToggle={() => setDetailOpen(true)} triggerRef={chipTrigger} />
    : undefined

  // 两格都没启用时**这一次根本不去读**（宿主把读口关了），所以卡片不许停在「正在加载」：
  // 它照旧渲染，两行各自说自己那一态。这也是「关掉来源不等于这张卡消失」的判据。
  // 第一支：**这块没有任何可用的源**（两格都没启用）→ 内容区盖共享遮罩、居中一颗「启用数据」。
  //
  // 不画表头骨架：骨架说的是「有表、只是这次没数」，而这一支连源都没开，画出来就是在暗示数据在。
  // 标题行**不给动作**——遮罩里那颗就是这张卡唯一的入口（同一个动作两颗按钮是上一轮收掉的形状）。
  //
  // 「源从未配置过」这一事实在这条链上判不出来（源是 `dashboardSourceModules.ts` 的固定条目，
  // 读者不能删源；`decideCellRead` 把「没配」并进了 `not-enabled`），所以这一支的判据是
  // 「两格都未启用」，不是「一个都没配」——要做真的那一支，得先有数据层事实。
  if (cellAvailability?.stablecoin && cellAvailability.etf) return <section className="mi-capital-conditions" aria-label={text.title}>
    <CapitalCardHeader text={text} tone="muted" />
    <div className="mi-source-veil-host" data-veiled="true">
      <div className="mi-source-veil" data-state="disabled">
        <p className="mi-source-state" data-state="disabled">
          <CircleSlash aria-hidden="true" className="mi-source-state__icon" size={14} />
          <span>{dataText('pages.intelligence.portal.data.sourcesNotEnabled')}</span>
        </p>
        <Button onClick={cellAvailability.stablecoin.onOpenSources} size="small">
          {dataText('pages.intelligence.portal.dashboard.crossAsset.enableData')}
        </Button>
      </div>
    </div>
  </section>

  if (requestInFlight) return <section className="mi-capital-conditions" data-state="loading" aria-label={text.title}>
    <CapitalCardHeader text={text} tone={tone} />
    {/* 逐块行内等待（用户 2026-12-14）：本地读是毫秒级，慢的是读口排队；排队时整卡换成
        spinner 会把本地已有的表和行一起遮掉。所以卡框、表头照常，只有还没回来的那一块
        在**它自己**的位置上说一句在等。点了「再试一次」也走这一支：新一次读已经开始，
        错误态立刻让位，不许挂在那儿等结果。加载态不给动作（界面设计 2026-11-12）：读者在等的时候
        按刷新只会叠加并发请求；失败落进终态（10s deadline / 两跳退避）后自有事故言与一颗动作。 */}
    <div className="mi-capital-conditions__content-row">
      <div className="mi-capital-conditions__summary">
        <StablecoinTable text={text} waiting={cellAvailability?.stablecoin === undefined}
          {...(cellAvailability?.stablecoin ? { cellOff: cellAvailability.stablecoin } : {})} />
        <EtfTable text={text} waiting={cellAvailability?.etf === undefined}
          {...(cellAvailability?.etf ? { cellOff: cellAvailability.etf } : {})} />
      </div>
      <EtfFlowBody view={cellAvailability?.etf ? { kind: 'cell-off', cellOff: cellAvailability.etf } : { kind: 'waiting' }} text={text} />
    </div>
    {refreshFailed ? <InlineNotice tone="danger">{text.refreshFailed}</InlineNotice> : null}
  </section>

  if (state.state === 'empty') return <section className="mi-capital-conditions" data-state="empty" aria-label={text.title}>
    <CapitalCardHeader text={text} tone={tone} />
    {/* 空态**不给动作**：`empty.not-yet` 在平台动作表里是 `forbidden`（`STATE_VIEW_ACTION_RULES`），
        它说的是「确实还没有发生过」，给按钮就是假出口；要动作得先改那张平台表（跨线契约），
        已报 Chief。原来那颗自绘的「刷新」也一并删掉——同一句话不许再挂第二颗。 */}
    <StateView state="empty" reasonCode="not-yet"
      productReason={{ key: 'pages.intelligence.portal.dashboard.capitalConditions.empty', resolve: () => text.empty }} />
  </section>

  // 整卡读不到：**结构全留**（用户 2026-11-11：「右边的图表可以继续显示，就是显示没数据的空表而已」）。
  // 卡框、表头、列名、行名照常渲染，数据格留空（不写 `—`、不逐格写「暂时读不到」），
  // 一句状态 + 一颗动作放在表头下面的第一行、跨全部数据列。换成一块 `StateView` 会把整张表拿掉，
  // 读者看到的是「这一块没做完」，不是「这次没读到」。
  if (state.state === 'unavailable') return <section className="mi-capital-conditions" data-state="unavailable" aria-label={text.title}>
    <CapitalCardHeader text={text} tone="bad" />
    <div className="mi-capital-conditions__content-row">
      <div className="mi-capital-conditions__summary">
        <StablecoinTable text={text} notice={noticeOf(state.reason, text, dataText, restartLabel, onRefresh)} />
        <EtfTable text={text} skeleton />
      </div>
      <EtfFlowBody view={{ kind: 'skeleton' }} text={text} />
    </div>
    {/* 面板级「重新采集失败」：提示条只报事、不带动作——上面那一行里的那颗就是同一个 `onRefresh`。 */}
    {refreshFailed ? <InlineNotice tone="danger">{text.refreshFailed}</InlineNotice> : null}
  </section>
  // 有格没启用 →「启用数据」（走那一格的宿主回跳）；都启用但 ETF 那块读不到 →「再试一次」。
  const firstCellOff = cellAvailability?.stablecoin ?? cellAvailability?.etf
  const titleAction = firstCellOff
    ? { label: dataText('pages.intelligence.portal.dashboard.crossAsset.enableData'), run: firstCellOff.onOpenSources }
    : state.etfReading.state === 'unreadable'
      ? { label: dataText('pages.intelligence.portal.data.retry'), run: onRefresh }
      : undefined
  // 右列判定：卡头与正文共用一次结果（四态同一条规则，不许只改有数据那一支）。
  const flow = flowViewOf(state, cellAvailability)

  return <section className="mi-capital-conditions" data-state={state.state} aria-label={text.title}>
    <CapitalCardHeader text={text} tone={tone} action={titleAction} />
    <div className="mi-capital-conditions__content-row">
      <div className="mi-capital-conditions__summary">
        {/* state-ternary: reviewed — 这一处只决定「要不要把采集时刻传给详情弹窗」，不决定任何内容画不画；
            unreadable 时本来就没有可信的采集时刻，传 undefined 只是不给那个时间戳。 */}
        <EtfFlowAnomalySignalDetailDialog
          verifiedAt={state.etfReading.state === 'unreadable' ? undefined : state.etfReading.verifiedAt}
          analysis={analysisSentence}
          chip={state.etfSignal ?? { state: 'hidden' }}
          onClose={closeDetail}
          open={detailOpen}
          text={text} />
        {/* These are the last numbers that read successfully. Saying so is the difference between
            "old" and "gone", and only one of those is true after a failed re-read. */}
        {state.stale ? <p className="mi-capital-conditions__stale" role="status">{text.staleRead}</p> : null}
        {/* 两格各自说话，而且**只说一次、摆法一致**：缺哪一格，就在那一格的表里用行内状态词说；
            同一张卡内不许「一行用行内词、另一块整块换成状态面」——那是缺陷不是风格。
            卡内不带按钮：这张卡的唯一动作在卡头右槽（见 `titleAction`）。 */}
        <StablecoinTable state={state} text={text} {...(cellAvailability?.stablecoin ? { cellOff: cellAvailability.stablecoin } : {})} />
        <EtfTable reading={state.etfReading} text={text} onRetry={onRefresh}
          {...(cellAvailability?.etf ? { cellOff: cellAvailability.etf } : {})} />
      </div>
      <EtfFlowBody view={flow} text={text} chip={chip} onOpenDaily={() => setDailyOpen(true)} />
    </div>
    {flow.kind === 'available' ? <CapitalFlowDialog open={dailyOpen} onClose={() => setDailyOpen(false)} rows={flow.rows} text={text} resolveText={dataText} /> : null}
    {/* 用户 2026-12-13：方案 C 的「外部资金条件」放卡底通栏。数据缺席时整块不画。 */}
    {leadGroups === undefined ? null : <CapitalLeadConditionsBlock groups={leadGroups} {...(leadStory === undefined ? {} : { story: leadStory })} />}
    {/* 面板级「重新采集失败」：提示条只报事、不带动作——上面那一行里的那颗就是同一个 `onRefresh`。 */}
    {refreshFailed ? <InlineNotice tone="danger">{text.refreshFailed}</InlineNotice> : null}
  </section>
}

/**
 * 卡头只放**卡片身份**（用户 2026-12-10「都挤在一起了」+「那个时间不用了」）：
 * 徽记 → 灯 → 卡名，右侧**只有动作**。观测时间彻底不显示了；`3 日净流…` 徽标与
 * 「市场资金流」分区标题讲的是右列那份数据，下沉到右列首行（见 `FlowHead`）。
 *
 * 直接子元素**只有两组**：左组（徽记 + 灯 + 卡名）与右槽（动作）。`flex-wrap: nowrap`，
 * 空间不够时只截卡名（共享类 `.mi-card-zodiac__card-name` 给），右槽不换行、不重叠。
 * 高度 22（与子鼠卡 `.mi-cross-asset__header` 同值）。灯的位置由共享 `[data-card-head]` 的 order 给。
 */
function CapitalCardHeader({ text, tone, action }: Readonly<{
  text: Text
  tone: CardStatusLightTone
  action?: Readonly<{ label: string; run: () => void }>
}>): React.ReactElement {
  const resolveText = useFundsLedgerText()
  const chrome = useFundsLedgerChrome()
  return <header className="mi-capital-conditions__header">
    <div className="mi-capital-conditions__header-lead" data-card-head>
      {chrome.renderZodiacMark()}
      <h2 data-card-title-with-zodiac>{chrome.renderZodiacName()}<span className="mi-card-zodiac__card-name">{text.title}</span></h2>
      {/* 灯在徽记与卡名之间；DOM 写在 h2 之后，靠共享 order 排第 2 位。 */}
      <span data-card-head-light><CardStatusLight tone={tone} ariaLabelKey={`ui.cardStatus.${tone}`} resolveText={resolveText} /></span>
    </div>
    <div className="mi-capital-conditions__header-slot">
      {action === undefined ? null : <button type="button" className="mi-capital-conditions__title-action" onClick={action.run}>{action.label}</button>}
    </div>
  </header>
}

/**
 * 右列第一行（用户 2026-12-10）：分区标题 + ⓘ + 窗口说明 + 读数徽标，日表入口贴右。
 * 这一行讲的是**右列这份数据**，不属于卡的身份，所以不挂在卡头里。
 * 四态都画（标题与 ⓘ 恒在）；窗口 / 徽标 / 日表入口只在有数据时画。
 */
function FlowHead({ text, view, chip, onOpenDaily }: Readonly<{
  text: Text
  view: CapitalFlowView
  chip?: React.ReactNode
  onOpenDaily?: () => void
}>): React.ReactElement {
  const resolveText = useFundsLedgerText()
  const key = (name: string): string => `pages.intelligence.portal.dashboard.capitalConditions.${name}`
  const showsChart = view.kind === 'available'
  return <div className="mi-capital-conditions__flow-head">
    <div className="mi-capital-conditions__flow-title">
      <h3>{text.etfFlow}</h3>
      {/* Everything the numbers cannot carry themselves lives here: what the series are and
          what each column covers. */}
      <Popover
        lines={[
          { labelKey: key('chartScopeNoteEtf') },
          { labelKey: key('columnScopeNote') }
        ]}
        resolveText={resolveText}
        trigger={(triggerProps) => <IconButton {...triggerProps} ariaLabelKey={key('infoAria')}
          icon={Info} size="sm" resolveText={resolveText} variant="plain" />} />
      {/* 窗口说明只在右列真有数据时出现（Chief 2026-12-09 定）；ⓘ 四态都在。 */}
      {showsChart ? <span className="mi-capital-conditions__chart-window">{text.chartWindow}</span> : null}
      {/* 窗口那句旁边的 ⓘ：读者看到「今天怎么没有」时，答案在这里，不进正文。 */}
      {showsChart ? helpTrigger({ text: text.chartWindowHelp }) : null}
    </div>
    {chip === undefined ? null : <div className="mi-capital-conditions__flow-signal">{chip}</div>}
    {showsChart && onOpenDaily !== undefined
      ? <button type="button" className="mi-capital-conditions__daily-button"
          aria-haspopup="dialog" onClick={onOpenDaily}>{text.expandDaily}</button>
      : null}
  </div>
}

/**
 * 右列正文：第一行是分区头（见 `FlowHead`），下面是图例 / 图 / 一句状态词。
 * 标题不再出现第二次——四态都只由 `FlowHead` 渲染一次。
 */
function EtfFlowBody({ view, text, chip, onOpenDaily }: Readonly<{
  view: CapitalFlowView
  text: Text
  chip?: React.ReactNode
  onOpenDaily?: () => void
}>): React.ReactElement {
  const resolveText = useFundsLedgerText()
  const inlineText = (key: string): string => resolveText(key)
  const head = <FlowHead text={text} view={view} chip={chip} onOpenDaily={onOpenDaily} />
  if (view.kind === 'skeleton') return <section className="mi-capital-conditions__etf-flow" data-etf-flow="skeleton">
    {head}
    <CapitalFlowLegend text={text} />
    <CapitalFlowChart rows={[]} text={text} />
  </section>
  // 行内状态词：这一块读不到（或这一格没启用）时只在这里说一句，不把整块换成状态面，
  // 也不在这里挂按钮——这张卡的动作在卡头右槽。
  if (view.kind === 'waiting') return <section className="mi-capital-conditions__etf-flow" data-etf-flow="waiting">
    {head}
    <div className="mi-capital-conditions__status-inline">
      <LoadingState layout="inline" size="sm" label={text.waiting} />
    </div>
  </section>
  if (view.kind === 'cell-off') return <section className="mi-capital-conditions__etf-flow" data-etf-flow="cell-off">
    {head}
    <CellSourceWord availability={view.cellOff} />
  </section>
  if (view.kind === 'unreadable') return <section className="mi-capital-conditions__etf-flow" data-etf-flow="unavailable">
    {head}
    <span className="mi-source-state" data-state="unreadable">
      <TriangleAlert aria-hidden="true" className="mi-source-state__icon" size={14} />
      <span>{inlineText('pages.intelligence.portal.data.temporarilyUnavailable')}</span>
    </span>
  </section>
  if (view.kind === 'not-yet') return <section className="mi-capital-conditions__etf-flow" data-etf-flow="not-yet">
    {head}
    <p className="mi-capital-conditions__daily-not-yet">
      {view.availableDays === 0 ? text.flowNoDays : format(text.flowNotEnoughDays, { days: view.availableDays })}
    </p>
  </section>
  return <section className="mi-capital-conditions__etf-flow" data-etf-flow="available">
    {head}
    <CapitalFlowLegend text={text} />
    <CapitalFlowChart rows={view.rows} text={text} />
  </section>
}

/** 挂载处（产品页）用到的组件入参类型。 */
export type CapitalConditionsPanelProps = Parameters<typeof CapitalConditionsPanel>[0]
