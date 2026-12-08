import { ChevronRight, CircleSlash, Info } from 'lucide-react'
import { CardZodiacMark } from '../../../pages/intelligence/CardZodiacMark'
import { useEffect, useState } from 'react'

import { Button, Switch } from 'antd'
import { Segmented } from '@platform/ui/components/segmented'

import { LoadingState } from '@platform/ui/components/loading'
import { IconButton } from '@platform/ui/components/icon-button'
import { Modal } from '@platform/ui/components/modal'
import { Popover } from '@platform/ui/components/popover'
import { Tooltip } from '@platform/ui/components/tooltip'
import { STATE_VIEW_ACTION_KEYS, useStateViewText } from '@platform/ui/components/state'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { OpenInterestWindow } from '../../../../contracts/openInterestHistory'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'
import type { DashboardFundingRateHistoryPoint, DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import {
  formatDashboardChange,
  positioningStateFor,
  type DashboardPositioningViewState,
  type DashboardSignalChip
} from '../../../pages/intelligence/dashboardOpenInterestModel'

import { SignalDetail } from '../shared'
import { useSignalAnalysisSentence } from '../shared/useSignalAnalysisSentence'
import { PositioningChartBody, PositioningChartSkeleton } from './PositioningChart'
import { PositioningRatioChart } from './PositioningRatioChart'
import { useDashboardRatio } from '../../../pages/intelligence/useDashboardRatio'
import { useDashboardFootprint } from '../../../pages/intelligence/useDashboardFootprint'
import { useDashboardLiquidationOverlay } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import { footprintDensityPolicy, type FootprintAsset } from '../../../../contracts/footprintDensity'
import { liquidationOverlayBands } from './positioningFootprintModel'
import { PositioningFootprintChart } from './PositioningFootprintChart'
import { Asset } from './positioningAsset'
import type { PositioningPanelText } from './positioningText'
import {
  projectPositioningCardState,
  type PositioningCellReason,
  type PositioningCells,
  type PositioningCellState
} from '../../../pages/intelligence/dashboardPositioningSourceState'
import { positioningNoteKeys, resolvePositioningNote } from './positioningNotes'
// 三态怎么画在独立模块里：句式落在结构行上，卡片骨架不动（用户 2026-11-11 定的形态）。
import { SourceStateLine, type SourceStateLineView } from './positioningSourceState'

import './PositioningPanel.css'

export type PositioningPanelProps = Readonly<{
  funding: DashboardFundingRateHistoryState
  positioning: DashboardPositioningViewState
  window: OpenInterestWindow
  onWindowChange: (window: OpenInterestWindow) => void
  text: PositioningPanelText
  /**
   * 两格各自的源可用性（判定在 `projectPositioningCells`，来自源注册表与格级启用表，不在本文件现算）。
   * 不传 = 两格都可用（老调用点与既有用例的行为不变）。
   */
  cells?: PositioningCells
  /** 未配置 / 未启用时的那个动作：去「设置 → 情报源」对应分组。 */
  onOpenSources?: () => void
  /** 费率那格读不到时的重读入口；不传就退到整卡的 `onReload`。 */
  onReloadFunding?: () => void
  /**
   * 多空比这一行画不画（2026-12-07）：未配置 / 关掉 → 整行不渲染、也**不发请求**。
   * 不传 = 不画（老调用点与既有用例行为不变）。
   */
  ratioEnabled?: boolean
  /** 足迹图那一行画不画（同一套四态与零请求口径）。不传 = 不画。 */
  footprintEnabled?: boolean
  /**
   * 宿主已读好的三份结果（2026-12-08）：卡面、抽屉与页面上这三行**共用同一份**，
   * 免得同一批数据被读三次。不传就退回本文件自己调 hook——老调用点与既有用例行为不变。
   */
  ratioState?: ReturnType<typeof useDashboardRatio>
  /** 资产选择同样可以由宿主给：宿主读的那一份和图上显示的那一份必须是同一个资产。 */
  ratioAsset?: FootprintAsset
  onRatioAssetChange?: (asset: FootprintAsset) => void
  footprintState?: ReturnType<typeof useDashboardFootprint>
  liquidationState?: ReturnType<typeof useDashboardLiquidationOverlay>
}>

// A strip above the plot belongs to the liquidation marks: a label drawn over the curves hid the
// very movement it was pointing at.
// The viewBox is width-driven: the drawing keeps its 1000×240 aspect and scales with the card, so text
// keeps its nominal size and the card does not blow up with the window.
/** 牌子那一行：方向进词，符号进数——两条规则各写各的，正号配“空头”而不是配“强平”。 */
function chipLabel(text: PositioningPanelText, chip: Extract<DashboardSignalChip, { state: 'alert' }>): string {
  const move = chip.pricePct !== undefined ? formatDashboardChange(chip.pricePct) : formatDashboardChange(chip.dropPct)
  const template = chip.direction === 'short' ? text.liquidationChipShort : text.liquidationChipLong
  return template
    .replace('{asset}', text.assets[chip.asset])
    .replace('{pct}', move)
    .replace('{multiple}', chip.volumeMultiple.toFixed(1))
}

/** 重试冷却：同一行、同一次失败之后 60 秒内不许再点——额度是三条端点共用的 10 次/60 秒。 */
export const RETRY_COOLDOWN_MS = 60_000

export function PositioningPanel({ funding, positioning, window, onWindowChange, text, cells, onOpenSources, onReloadFunding, ratioEnabled, footprintEnabled, ratioState, footprintState, liquidationState, ratioAsset: hostRatioAsset, onRatioAssetChange }: PositioningPanelProps): React.ReactElement {
  const [ownRatioAsset, setOwnRatioAsset] = useState<FootprintAsset>('btc')
  const ratioAsset = hostRatioAsset ?? ownRatioAsset
  const setRatioAsset = onRatioAssetChange ?? setOwnRatioAsset
  const ownRatio = useDashboardRatio({ enabled: ratioEnabled === true, asset: ratioAsset })
  const ratio = ratioState ?? ownRatio
  /**
   * 足迹图看哪一个资产、要不要叠清算层，是读者当场点的两件事，所以状态住在这里：
   * 读失败时这两颗也得点得动（图那一块只在 `available` 时才画得出来）。
   * 清算层**默认关**：它是模型估算的参考层，不开就一次请求都不发。
   */
  const [footprintAsset, setFootprintAsset] = useState<FootprintAsset>('btc')
  const [liquidationOn, setLiquidationOn] = useState(false)
  /**
   * 重试冷却的状态：每一行各自一份（ratio / footprint），用「上一次点重试的时刻」判断。
   * 冷却按「同一次失败」计：重试之后是新的 attempt，重新从头计时。
   */
  const [ratioRetryAt, setRatioRetryAt] = useState<number | undefined>(undefined)
  const [footprintRetryAt, setFootprintRetryAt] = useState<number | undefined>(undefined)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const cooling = (at: number | undefined): boolean => at !== undefined && nowMs - at < RETRY_COOLDOWN_MS
  /** 被限流：文案换一句，并自动进冷却（把额度让给每小时采集），不许读者一直点。 */
  useEffect(() => {
    if (ratioRetryAt === undefined && footprintRetryAt === undefined) return
    // 冷却结束自动恢复：一秒一跳，到点那一下就不再禁用。
    const timer = setInterval(() => { setNowMs(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [ratioRetryAt, footprintRetryAt])
  const ownFootprint = useDashboardFootprint({ enabled: footprintEnabled === true, asset: footprintAsset })
  const ownLiquidation = useDashboardLiquidationOverlay({ enabled: footprintEnabled === true && liquidationOn, asset: footprintAsset })
  const footprint = footprintState ?? ownFootprint
  const liquidation = liquidationState ?? ownLiquidation
  /** 被限流：文案换一句，并自动进冷却（把额度让给每小时采集），不许读者一直点。 */
  const RATE_LIMITED = 'futures-crowding-rate-limited'
  const ratioLimited = ratio.state.state === 'unavailable' && ratio.state.failureCode === RATE_LIMITED
  const footprintLimited = footprint.state.state === 'unavailable' && footprint.state.failureCode === RATE_LIMITED
  useEffect(() => {
    if (ratioLimited) setRatioRetryAt(Date.now())
  }, [ratioLimited])
  useEffect(() => {
    if (footprintLimited) setFootprintRetryAt(Date.now())
  }, [footprintLimited])
  const formatTime = useShellTimeFormat()
  const resolveProductKey = useProductTextKey()
  // 口径说明收在一颗 ⓘ 里（界面 2026-11-08）：正文只留读数与证据，元说明不占版面。
  const resolveNote = resolvePositioningNote(useShellLanguage())
  // 重试那一枚的文案归平台（`ui.state.action.retry`）：这行不造句，也不新造第二个「重试」。
  const stateText = useStateViewText()
  const analysisSentence = useSignalAnalysisSentence(positioning.state === 'available' ? positioning.signalAnalysis : undefined)
  // 牌子本身就是入口（界面设计 v2，2026-11-08）：没有再单独一颗「口径说明」。牌子只在规则命中时
  // 存在——没有读数就没有可解释的口径，给入口等于给空盒子。
  // 牌子在弹层打开时**不重建**：焦点回位是 antd 在 afterClose 里把焦点送回「打开前的那个节点」，
  // 牌子一旦换成另一个节点，回位就落到 `<body>`。所以说明气泡靠一条 CSS 让位（见 PositioningPanel.css），
  // 而不是靠把 `Tooltip` 从树上摘掉。
  const [dialogOpen, setDialogOpen] = useState(false)
  // The chip the module's rule produced, if any. A hidden chip renders nothing at all — no empty
  // container, no grey "normal": an always-present badge becomes background noise within a fortnight.
  const signal = positioning.state === 'available' ? positioning.signal : undefined
  const chip = signal && signal.state !== 'hidden' ? signal : undefined
  const alertChip = chip?.state === 'alert' ? chip : undefined
  /**
   * 强平判定的三种说法，卡面脚注区一行、互斥（产品 2026-11-08）。
   *
   * 判据全部来自同一份投影，不另算：牌子 `hidden` = 读到了、判完了、零命中；`unreadable` =
   * 规则那次没读到；`insufficient` = 读到了但成交量腿不齐。第三种以前只给一枚「数据不齐」的
   * 状态牌、第二种只给一个 16px 感叹号——两者都说不清「是没命中，还是没读到」。
   *
   * 整卡本身不可用时（空 / 读失败 / 加载中）这行不出现：骨架与状态行已经在说同一件事。
   */
  // 判据直接读投影里的牌子状态（不从上面那个只为「显示哪些牌子」过滤过的 `chip` 取：
  // `hidden` 恰恰是被过滤掉的那一种，而「没命中」正是它）。
  const liquidationNote: 'noHit' | 'unreadable' | 'insufficient' | undefined =
    positioning.state !== 'available'
      ? undefined
      : positioning.signal.state === 'alert'
        ? undefined
        : positioning.signal.state === 'unreadable'
          ? 'unreadable'
          : positioning.signal.state === 'insufficient'
            ? 'insufficient'
            : 'noHit'
  // 这行只在整卡可用时存在，但 JSX 里读不到那个收窄：把重读入口先取出来。
  const reloadPositioning = positioning.state === 'available' ? positioning.onReload : undefined
  const liquidationNoteText = liquidationNote === 'noHit'
    ? text.liquidationNoteNoHit
    : liquidationNote === 'unreadable'
      ? text.liquidationNoteUnreadable
      : liquidationNote === 'insufficient'
        ? text.liquidationNoteInsufficient
        : undefined
  const header = (extra?: React.ReactNode, showTabs = true) => (
    <header className="mi-positioning-panel__head">
      <h2 data-card-title-with-zodiac><CardZodiacMark moduleId="open-interest" /><span className="mi-card-zodiac__card-name">{text.pairTitle}</span></h2>
      {alertChip ? (
        // 说明与点击并存：说明是规则/窗口/「这是推断值」那一句，悬停与聚焦都能读到；气泡在下、
        // 点在牌子上。牌子本身不重建（弹层打开时只让气泡让位），焦点回位才落得回它身上。
        <Tooltip resolveText={resolveProductKey}
          labelKey="pages.intelligence.portal.dashboard.positioning.signalHover"
          labelParams={{ rule: text.signalDetailsRuleName, window: text.window15m, kind: text.signalKindInferred }}>
          {/* 牌子即入口：可见文字就是读数，后面一句话说清点开会怎样（label-in-name 成立）。
              没有 `aria-expanded`——弹层不是就地展开；回车与空格由原生 `button` 给。 */}
          <button type="button" className="mi-positioning-panel__signal" data-state="alert"
            aria-haspopup="dialog"
            aria-label={`${chipLabel(text, alertChip)} · ${text.helpDetailsLabel}`}
            onClick={() => setDialogOpen(true)}>
            {chipLabel(text, alertChip)}
            {/* 只表示「点开有东西」：不是第二颗按钮，也不抢读数本身的注意力。 */}
            <ChevronRight aria-hidden="true" className="mi-positioning-panel__signal-chevron" size={6} strokeWidth={2} />
          </button>
        </Tooltip>
      ) : null}
      {/* 标题右边那一颗：这一张卡上唯一的「补数据」入口（用户 2026-11-11）。 */}
      {titleAction ? <Button data-positioning-title-action="true" size="small" onClick={titleAction.run}>{titleAction.label}</Button> : null}
      {extra}
      {showTabs ? <WindowTabs window={window} onWindowChange={onWindowChange} text={text} /> : null}
    </header>
  )

  // A leg that read fine keeps its rate even when the other leg did not: one unreadable leg must
  // not erase a reading that is right there (its own line below says why the other is unknown).
  const fundingLeg = (leg: 'btc' | 'eth'): readonly DashboardFundingRateHistoryPoint[] =>
    funding.state === 'available' || funding.state === 'partial' ? funding[leg] ?? [] : []
  const btcRate = fundingLeg('btc')
  const ethRate = fundingLeg('eth')
  const fundingMissingNote = funding.state === 'partial'
    ? (['btc', 'eth'] as const).flatMap((asset) => {
        const reason = funding.missing[asset]
        return reason === undefined ? [] : [text.fundingMissingLeg
          .replace('{asset}', text.assets[asset])
          .replace('{reason}', text.fundingMissingReasons[reason])]
      }).join(' · ')
    : ''
  const available = positioning.state === 'available'
  // 空态与读不到都带重读入口；读到了就没有可重读的东西。
  const positioningRetry = positioning.state === 'unavailable' || positioning.state === 'empty' ? positioning.onReload : undefined
  // 两格的源可用性：判定在投影里（注册表 / 格级启用 / 这次读到没有），本文件只按它决定画哪半。
  const cardSourceState = cells ? projectPositioningCardState(cells) : undefined
  const oiState: PositioningCellState = cells?.oi ?? 'available'
  const fundingCellState: PositioningCellState = cells?.funding ?? 'available'
  const oiReady = oiState === 'available'
  const fundingReady = fundingCellState === 'available'
  // 每格一颗主动作：未配置 → 去配置；未启用 → 去启用（同一处，落在该源那一行）；读不到 → 再试一次。
  const cardSourceReason: PositioningCellReason | undefined = cells?.reasons.oi ?? cells?.reasons.funding
  // 整卡「再试一次」把两格一起重读：两格都不可用时读者要的是「再读一次这张卡」。
  const cardRetry = (): void => { positioningRetry?.(); onReloadFunding?.() }
  // 未配置 / 未启用的动作永远有一颗真按钮：宿主没接线时落到共享导航（同一个目的地：设置 → 情报源）。
  const cardOpenSources = onOpenSources ?? openIntelligenceSourcesSettings
  // 两个时刻都来自投影（同源）：曲线末点与折叠前的最新读数。这里不再 `at(-1)` 现取——
  // 各算一处，窗口切换时就会出现「写着 01:00 · 01:45，但曲线末点其实不是 01:00」。
  const pointAt = available ? positioning.pointAt : undefined
  const newestReadingAt = available ? positioning.newestReadingAt ?? positioning.pointAt : undefined
  // 形状/版本不符的唯一出口：完全退出后重开（重试必然再失败）。
  const restartAction = { label: stateText(STATE_VIEW_ACTION_KEYS.restart_app), run: () => { void globalThis.window.platform.app.relaunch() } }
  /**
   * 每一格的一句状态，落在图表上方那一行里——卡片骨架不动，只换这一行（用户 2026-11-11）。
   *
   * 句子里**不带动作**：整张卡只有一个动作入口，在标题行（见 `titleAction`）；同一张卡两颗
   * 「去启用」就是两个入口。顺序与判定顺序一致：未配置 → 未启用 → 读不到；「没有数据」用产品自己那句。
   */
  const sourceNotes: SourceStateLineView[] = cardSourceState
    ? [{ state: cardSourceState, ...(cardSourceReason ? { reason: cardSourceReason } : {}) }]
    : [
        ...(oiReady ? [] : [{
          label: text.notional, state: oiState,
          ...(cells?.reasons.oi ? { reason: cells.reasons.oi } : {})
        } as SourceStateLineView]),
        ...(fundingReady ? [] : [{
          label: text.rateLabel, state: fundingCellState,
          ...(cells?.reasons.funding ? { reason: cells.reasons.funding } : {})
        } as SourceStateLineView]),
        ...(positioning.state === 'empty' && oiReady ? [{ state: 'empty' as const }] : []),
        ...(positioning.state === 'unavailable' && oiReady
          ? [{
              state: 'unreadable' as const,
              ...(positioning.cause === 'contract-mismatch' ? { sentence: text.contractMismatch } : {}),
              ...(positioning.cause ? { reason: positioning.cause } : {})
            }]
          : [])
      ]

  // 用户 2026-11-11 的三条分支：两格都**未启用** → 整块遮罩 + 居中一颗；部分缺 → 骨架 + 标题行一颗；
  // 全都配好 → 没有任何动作。标题行那颗在遮罩那一支不画——遮罩里那颗才是入口，两个入口就是两个。
  //
  // 不判「从没配过」：这张卡的源是注册表里的固定条目，读者删不掉（`dashboardSourceModules.ts`），
  // 「没配」在链路上被并进 `not-enabled`，判不出来就别造一个看着像的判据（Chief 2026-11-11 事实）。
  const allCellsDisabled = cells !== undefined && cells.oi === 'disabled' && cells.funding === 'disabled'
  const anyCellNotEnabled = oiState === 'missing' || fundingCellState === 'missing'
    || oiState === 'disabled' || fundingCellState === 'disabled'
  const anyReadFailed = oiState === 'unreadable' || fundingCellState === 'unreadable'
    || positioning.state === 'unavailable'
  const shapeMismatch = positioning.state === 'unavailable' && positioning.cause === 'contract-mismatch'
    || cells?.reasons.oi === 'contract-mismatch' || cells?.reasons.funding === 'contract-mismatch'
  const titleAction: Readonly<{ label: string; run: () => void }> | undefined = allCellsDisabled
    ? undefined
    : anyCellNotEnabled
      ? { label: text.enableData, run: cardOpenSources }
      : anyReadFailed
        ? (shapeMismatch
            ? restartAction
            : { label: stateText(STATE_VIEW_ACTION_KEYS.retry), run: cardRetry })
        : undefined

  return (
    <section className="mi-positioning-panel" data-state={positioning.state} data-funding-state={funding.state} data-window={window}
      data-stale={available && positioning.staleSince ? 'true' : undefined}>
      {header(
        <>
          {pointAt
            ? <small className="mi-positioning-panel__asof">{text.observedAt} {formatTime(pointAt)}
                {/* 界面设计 2026-11-10：两个时刻不同才写第二段（7 天窗口的折叠点最多比最新读数早 45 分钟）。
                    不用括号——括号读作「补充/次要」，而「最新读数更晚」在这个窗口是同等级的关键事实；
                    也不加第三套词，只用「观测时间」「最新读数」这两段。 */}
                {pointAt && newestReadingAt && newestReadingAt !== pointAt
                  ? <> · {text.newestReading} {formatTime(newestReadingAt)}</>
                  : null}
                {available && positioning.staleSince ? text.staleSuffix.replace('{stale}', text.stale) : ''}</small>
            : null}
        </>
      )}
      {/*
        弹层里三组，讲的是同一件事的三个层次：这次读数是什么、这张卡在读什么、口径上哪里容易读错。
        读数原先挂在牌子下面就地展开；牌子现在只开这一个弹层，那些数字跟着进来，否则它们没有第二个家。

        `mi-sample-surface` 挂在弹层根上：弹窗 portal 到 `<body>`，页面根上的门户色板到不了这里，
        不带它，`--mi-dashboard-*` 会全部解析成空（资金流那张卡的柱子就这样透明过一次）。
      */}
      {alertChip ? (
        <Modal open={dialogOpen} width="standard"
          ariaLabelKey="pages.intelligence.portal.dashboard.positioning.signalDetailsTitle"
          onClose={() => setDialogOpen(false)}
          className="mi-sample-surface mi-positioning-panel__help-modal"
          destroyOnHidden
          resolveText={resolveProductKey}>
          <div className="mi-positioning-panel__help-dialog">
            {/* 标题行：标题文字在前、ⓘ 紧跟其后，同一行、间距 4px（用户 2026-11-08 的截图：
                「这个 icon hover 给我放到标题边上不行吗」）。**不许**推到行尾——`space-between`
                与 `margin-left: auto` 会让图标和它解释的文字脱钩。弹层因此改成无头、标题画在正文第一行。 */}
            <div className="mi-positioning-panel__dialog-head">
              <h3 className="mi-positioning-panel__dialog-title">{text.signalDetailsTitle}</h3>
              <Popover lines={positioningNoteKeys.map(labelKey => ({ labelKey }))} resolveText={resolveNote}
                trigger={triggerProps => (
                  <IconButton {...triggerProps}
                    ariaLabelKey="pages.intelligence.portal.dashboard.positioning.helpDetailsLabel"
                    icon={Info} resolveText={resolveProductKey} size="sm" variant="plain" />
                )} />
            </div>
            <SignalDetail
              id="mi-positioning-signal-detail"
              titleKey="pages.intelligence.portal.dashboard.positioning.signalDetailsTitle"
              rows={[
                // 第一行回答「这次分析到哪一步」：读者点开牌子最先想知道的是分析会不会来。
                ...(analysisSentence ? [{ labelKey: 'pages.intelligence.portal.dashboard.signalAnalysis.label', value: analysisSentence }] : []),
                // The rule's own words, never its internal id: the reader came to check the reading,
                // not to learn a code name.
                { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsRule', value: text.signalDetailsRuleName },
                { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsWindow', value: text.window15m },
                { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsDrop', value: formatDashboardChange(alertChip.dropPct) },
                { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsVolume', value: `${alertChip.volumeMultiple.toFixed(1)}×` },
                { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsObservedAt', value: formatTime(alertChip.observedAt) }
              ]}
              noteKey="pages.intelligence.portal.dashboard.positioning.signalDetailsNote" />
          </div>
        </Modal>
      ) : null}
      {allCellsDisabled ? (
        /* 两格都没启用：读者这一屏还没有可以读的数。数据区整块盖共享遮罩，居中一颗「启用数据」；
           标题行保留（读者得知道这是哪张卡），标题行那颗按钮此时不画——遮罩里那颗才是入口，
           两个入口就是两个。不画骨架：连要不要读都还没开的时候，空图框是假承诺。 */
        <div className="mi-positioning-panel__body mi-source-veil-host" data-card-state="disabled" data-veiled="true">
          <div className="mi-source-veil" data-state="disabled">
            <p className="mi-source-state" data-state="disabled">
              <CircleSlash aria-hidden="true" className="mi-source-state__icon" size={14} />
              <span>{text.sourceDisabled.replace('{source}', text.sourceName)}</span>
            </p>
            <Button size="small" onClick={cardOpenSources}>{text.enableData}</Button>
          </div>
        </div>
      ) : (
      <div className="mi-positioning-panel__body" data-card-state={cardSourceState ?? 'available'}>
        {/* 左列：两行资产位始终在。不可用的格给占位（`—`），不是整行消失。 */}
        <div className="mi-positioning-panel__summary">
          <Asset asset="btc" text={text} rate={fundingReady ? btcRate.at(-1) : undefined} rateAgo={fundingReady ? btcRate.at(-4) : undefined}
            change={available && oiReady ? positioning.changeBtc : undefined}
            notional={available && oiReady ? positioning.btc.at(-1) : undefined}
            state={available && oiReady ? positioningStateFor(positioning, btcRate, positioning.changeBtc) : undefined} />
          <Asset asset="eth" text={text} rate={fundingReady ? ethRate.at(-1) : undefined} rateAgo={fundingReady ? ethRate.at(-4) : undefined}
            change={available && oiReady ? positioning.changeEth : undefined}
            notional={available && oiReady ? positioning.eth.at(-1) : undefined}
            state={available && oiReady ? positioningStateFor(positioning, ethRate, positioning.changeEth) : undefined} />
        </div>
        {/* 右列：显式第 2 列。状态行与骨架都不许把图挪走（Chief 2026-11-11 的布局根因）。 */}
        <div className="mi-positioning-panel__chart-wrap">
          {sourceNotes.map((note, index) => (
            <SourceStateLine key={`${note.state}-${note.label ?? 'card'}-${index}`} view={note} text={text} resolveText={resolveProductKey} />
          ))}
          {/* 只有「这一格已启用、正在读」才算等待：被关掉/没配置的格不会自己变出数据，等它就是在骗人。 */}
          {oiReady && positioning.state === 'loading' || fundingReady && funding.state === 'loading'
            ? <LoadingState label={text.loading} minHeight={140} />
            : available && oiReady
              ? /* 费率那一格不可用时只画持仓线，不画半张柱子图；缺的那格由上面那行说明。
                   量容器、排牌、那句截断数在图那一块里同源算，拆两处就会各算一套。 */
                <PositioningChartBody positioning={positioning} funding={fundingReady ? funding : { state: 'unavailable' }}
                  text={text} fundingNote={fundingReady ? fundingMissingNote : ''} />
              : <PositioningChartSkeleton text={text} />}
        </div>
      </div>
      )}
      {/*
        多空比这一行（2026-12-07）：固定近 7 天，不跟卡头的 7天/24小时 切换。
        四态：未配置/关掉 → 整行不渲染且不发请求（`ratioEnabled` 为 false）；
        其余三态在这里各给一句话，图本身只画 `available`（图不自己长空态）。
      */}
      {ratioEnabled === true
        ? <div className="mi-positioning-panel__ratio-row" data-ratio-state={ratio.state.state}>
          {ratio.state.state === 'available'
            ? <PositioningRatioChart result={ratio.state.result} text={text}
              asset={ratioAsset} onAssetChange={setRatioAsset} />
            : ratio.state.state === 'loading' || ratio.state.state === 'idle'
              ? /* 与图同高：加载完高度不变，卡片不会跳（界面设计 2026-12-07）。 */
                <LoadingState label={text.ratioLoading} minHeight={150} />
              : <p className="mi-positioning-panel__ratio-note">
                {ratio.state.state === 'empty' ? text.ratioEmpty : ratioLimited ? text.rateLimited : text.ratioUnavailable}
                {ratio.state.state === 'unavailable'
                  ? <button type="button" className="mi-positioning-panel__ratio-retry"
                    disabled={cooling(ratioRetryAt)}
                    data-retry-cooling={cooling(ratioRetryAt) ? 'true' : 'false'}
                    onClick={() => { setRatioRetryAt(Date.now()); ratio.reload() }}>
                    {cooling(ratioRetryAt) ? text.retryCooling : text.ratioRetry}
                  </button>
                  : null}
              </p>}
        </div>
        : null}
      {/* 足迹图那一行：与多空比同一套四态；未配置/关掉整行不渲染，且零请求。
          行头住在这一行而不是图里：资产切换与「清算层」开关在读取失败时也要点得动。 */}
      {footprintEnabled === true
        ? <div className="mi-positioning-panel__footprint-row" data-footprint-state={footprint.state.state}>
          <div className="mi-positioning-footprint__head">
            <span className="mi-positioning-footprint__title">{text.footprintTitle}</span>
            <Segmented
              items={[
                { value: 'btc', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.btc' },
                { value: 'eth', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.eth' }
              ]}
              value={footprintAsset}
              onChange={(value) => setFootprintAsset(value === 'eth' ? 'eth' : 'btc')}
              ariaLabelKey="pages.intelligence.portal.dashboard.positioning.footprintAssetGroup"
              resolveText={resolveProductKey} />
            <span className="mi-positioning-footprint__window">{text.footprintWindow}</span>
            <span className="mi-positioning-footprint__howto">{text.footprintHowTo}</span>
            <span className="mi-positioning-footprint__toggle">
              <Switch size="small" checked={liquidationOn} aria-label={text.liquidationToggle}
                onChange={setLiquidationOn} />
              <span>{text.liquidationToggle}</span>
              <Popover lines={[{ labelKey: 'pages.intelligence.portal.dashboard.positioning.liquidationNote' }]}
                resolveText={resolveProductKey}
                trigger={triggerProps => (
                  <IconButton {...triggerProps}
                    ariaLabelKey="pages.intelligence.portal.dashboard.positioning.liquidationNoteLabel"
                    icon={Info} resolveText={resolveProductKey} size="sm" variant="plain" />
                )} />
            </span>
          </div>
          {footprint.state.state === 'available'
            ? <PositioningFootprintChart result={footprint.state.result} asset={footprintAsset} text={text}
              liquidationBands={liquidation.state.state === 'available'
                ? liquidationOverlayBands(liquidation.state.result.levels, footprintDensityPolicy.bandWidth[footprintAsset], {
                  // 单条带不得超过价格区间的 3%，但**不低于该资产自身的档宽**——20 美元的 ETH 档
                  // 在 500 宽的区间里本来就占 4%，那是正常的一条，不是聚簇失效。
                  // 真机那次是 203 宽（占 40%）：沿价格链一路合并的结果。
                  maximumBandWidth: Math.max(
                    footprintDensityPolicy.bandWidth[footprintAsset],
                    (liquidation.state.result.rangeHigh - liquidation.state.result.rangeLow) * 0.03
                  )
                })
                : []} />
            : footprint.state.state === 'loading' || footprint.state.state === 'idle'
              ? <LoadingState label={text.footprintLoading} minHeight={220} />
              : <p className="mi-positioning-panel__ratio-note">
                {footprint.state.state === 'empty' ? text.footprintEmpty : footprintLimited ? text.rateLimited : text.footprintUnavailable}
                {footprint.state.state === 'unavailable'
                  ? <button type="button" className="mi-positioning-panel__ratio-retry"
                    disabled={cooling(footprintRetryAt)}
                    data-retry-cooling={cooling(footprintRetryAt) ? 'true' : 'false'}
                    onClick={() => { setFootprintRetryAt(Date.now()); footprint.reload() }}>
                    {cooling(footprintRetryAt) ? text.retryCooling : text.footprintRetry}
                  </button>
                  : null}
              </p>}
          {/* 清算层自己读不到时给具名的一句：不许画一层空的带，也不许消失得不留话。 */}
          {liquidationOn && liquidation.state.state === 'unavailable'
            ? <p className="mi-positioning-panel__ratio-note" data-liquidation-gap="unavailable">{text.liquidationUnavailable}</p>
            : liquidationOn && liquidation.state.state === 'empty'
              ? <p className="mi-positioning-panel__ratio-note" data-liquidation-gap="empty">{text.liquidationEmpty}</p>
              : null}
        </div>
        : null}
      {liquidationNoteText ? (
        // 一行，muted，不是警报色：它说的是判定的结论，不是「我们出错了」。
        <p className="mi-positioning-panel__liquidation-note" data-liquidation-note={liquidationNote} role="status">
          {liquidationNoteText}
          {liquidationNote === 'unreadable'
            // 「读不到」后面跟那枚既有重试：读者在这行要的是一个动作和一个结论，不是诊断。
            ? <button type="button" className="mi-positioning-panel__liquidation-retry"
                onClick={reloadPositioning}>{stateText(STATE_VIEW_ACTION_KEYS.retry)}</button>
            : null}
        </p>
      ) : null}
    </section>
  )
}

function WindowTabs({ window, onWindowChange, text }: Readonly<{ window: OpenInterestWindow; onWindowChange: (window: OpenInterestWindow) => void; text: PositioningPanelText }>): React.ReactElement {
  // One Tab reaches the group; the arrow keys move focus and Enter/Space picks. Both options and
  // the group's own name are keys, so the sentences never live in this file.
  const resolveText = useProductTextKey()
  return (
    <div className="mi-positioning-panel__tabs">
      <Segmented
        value={window}
        items={[
          { value: '7d', labelKey: 'pages.intelligence.portal.dashboard.positioning.window7d' },
          { value: '24h', labelKey: 'pages.intelligence.portal.dashboard.positioning.window24h' }
        ]}
        ariaLabelKey="pages.intelligence.portal.dashboard.positioning.windowGroup"
        resolveText={resolveText}
        onChange={value => onWindowChange(value as OpenInterestWindow)} />
    </div>
  )
}
