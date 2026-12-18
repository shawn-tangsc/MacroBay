import type { CockpitDrawerText } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import { DerivativesUiProvider } from '@capabilities/derivatives/ui'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { OpenInterestWindow } from '@capabilities/derivatives/ui'
import { memo, useEffect, useRef, useState } from 'react'

import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { Switch } from 'antd'
import { CircleAlert, Info, TriangleAlert } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { CardStatusLight, type CardStatusLightTone } from '@platform/ui/components/card-status-light'
import { Popover } from '@platform/ui/components/popover'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'
import type { DerivativesReadRuntime, DerivativesUiRuntime } from '@capabilities/derivatives/ui'

import { PositioningPanel } from '@capabilities/derivatives/ui'
import { WindowTabs } from '@capabilities/derivatives/ui'
import { CockpitDrawerDials } from '@capabilities/derivatives/ui'
import { CockpitLiquidationBars } from '@capabilities/derivatives/ui'
import {
  CockpitLiquidationOrders, CockpitLiquidationMap,
  CockpitWhalePositions
} from '@capabilities/derivatives/ui'
import { CockpitLiquidationHeatmapView } from '@capabilities/derivatives/ui'
import type { CockpitExtraProps } from '@capabilities/derivatives/ui'
import { cockpitExtrasUnavailable } from '../../../shared/ipc/intelligenceCockpitExtrasClient'
import { cockpitCardInputs, cockpitCardView } from '@capabilities/derivatives/ui'
import { cockpitDrawerSections, cockpitSectionLightText, COCKPIT_DRAWER_SECTION_IDS } from '@capabilities/derivatives/ui'
import { PositioningRatioChart } from '@capabilities/derivatives/ui'
import { PositioningFootprintChart } from '@capabilities/derivatives/ui'
import { liquidationOverlayBands } from '@capabilities/derivatives/ui'
import { footprintDensityPolicy } from '@capabilities/derivatives/ui'
import { footprintLiquidationBands } from '@capabilities/derivatives/ui'
import { positioningLiquidationNote } from '@capabilities/derivatives/ui'
import type { CockpitLiquidationSource } from '@capabilities/derivatives/ui'
import type { useDashboardRatio } from '@capabilities/derivatives/ui'
import type { useDashboardFootprint } from '@capabilities/derivatives/ui'
import type { useDashboardLiquidationOverlay } from '@capabilities/derivatives/ui'
import type { PositioningPanelText } from '@capabilities/derivatives/ui'

/**
 * 抽屉正文的骨架（2026-12-08 第 3 阶段）：关键数字条 + 五块各一段 + 锚点导航 + 底部口径。
 *
 * 这一阶段只把**结构**摆齐：每块左上角小标题 + 一句「怎么看」（直接用页面上那几句的键，
 * 不新写解释句），图体留给第 4 阶段填。数据没接之前，图体写「未接」，**不编数**。
 *
 * 五块按用户点名的顺序，一块都不合并：
 * ① 三只表 ② 持仓名义额+费率 ③ 多空比三线 ④ 成交密集带 ⑤ 强平判定一行。
 */
export type CockpitDrawerSectionsProps = Readonly<{
  ui: DerivativesUiRuntime
  readRuntime: DerivativesReadRuntime
  text: CockpitDrawerText
  asset: 'btc' | 'eth'
  window: OpenInterestWindow
  onWindowChange: (window: OpenInterestWindow) => void
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  positioningText?: PositioningPanelText
  ratio?: ReturnType<typeof useDashboardRatio>
  footprint?: ReturnType<typeof useDashboardFootprint>
  /** 清算层连同它的开关：开关只有一份，抽屉与卡面共用（`cockpitCardSources`）。 */
  liquidation?: CockpitLiquidationSource
  /**
   * 三只表读数用的那份清算（卡面 `cardLiquidation`：常开、库优先）。
   * 与上面那个开关分开：开关决定画不画那层带，不决定读不读——2026-12-09 真机中表一直是「未接」，
   * 就是因为抽屉拿的是默认关的那一份。
   */
  liquidationRead?: ReturnType<typeof useDashboardLiquidationOverlay>
  /** 实时现价（与卡面同一份行情）：放大版三只表与卡面用同一个价算距离。 */
  quote?: Readonly<{ price: number }>
  /** 第 ⑥–⑧ 段的三块数据（一次读、一个 asOf，三块各自三态）。 */
  extras?: CockpitExtraProps
  ratioAsset?: 'btc' | 'eth'
  onRatioAssetChange?: (asset: 'btc' | 'eth') => void
}>

/** 数据没变就不重绘（用户 2026-12-10 卡顿）：行情价每秒变一次，会带着整张抽屉重渲染；
 *  这几块的输入（`extras` / `text` / `formatTime`）都是稳定引用，memo 之后只重画真正变了的那块。 */
const BarsChart = memo(CockpitLiquidationBars)
const OrdersList = memo(CockpitLiquidationOrders)
const MapChart = memo(CockpitLiquidationMap)
const WhaleChart = memo(CockpitWhalePositions)
const HeatmapChart = memo(CockpitLiquidationHeatmapView)
const DialsRow = memo(CockpitDrawerDials)

export const COCKPIT_DRAWER_SECTION_COUNT = COCKPIT_DRAWER_SECTION_IDS.length

export function CockpitDrawerSections(props: CockpitDrawerSectionsProps): React.JSX.Element {
  const { text } = props
  // 时间一律走壳的统一格式化（跟读者设置时区）：桶的起止、热力图的列头都不许自己拼 ISO。
  const formatTime = useShellTimeFormat()
  /**
   * 每段标题后面那颗灯（用户 2026-12-10）：判据全在 `cockpitSectionTone` 里按**数据 state** 算，
   * 渲染层不猜；页头那颗取同一份结果的最差值。
   */
  const rawSections = cockpitDrawerSections({
    ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
    ...(props.funding === undefined ? {} : { funding: props.funding }),
    ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
    ...(props.footprint === undefined ? {} : { footprint: props.footprint }),
    ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
    ...(props.liquidationRead === undefined ? {} : { liquidationRead: props.liquidationRead }),
    ...(props.extras === undefined ? {} : { extras: props.extras })
  })
  // 收窄一次、给下面几处用：`props.footprint?.state.result` 在 JSX 里 TS 追不到判别式。
  const footprintReading = props.footprint?.state.state === 'available' ? props.footprint.state.result : undefined
  const footprintAvailable = footprintReading !== undefined && props.positioningText !== undefined
  // 默认开（用户 2026-12-09）：有这份源就按开处理（宿主显式关掉才是关）。
  const liquidationOn = props.liquidation !== undefined && props.liquidation.enabled !== false
  // 清算层只在真的读到档位时才叠；开关关着、或这一层读不到，就按原价轴画（不是画一条空带）。
  const bands = liquidationOn && props.liquidation?.state.state === 'available'
    ? footprintLiquidationBands(props.liquidation.state.result, props.asset)
    : []
  // 三只表放大读的是**卡面那份常开清算**（`liquidationRead`），不是页面那个开关。
  const view = cockpitCardView(cockpitCardInputs({
    asset: props.asset,
    ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
    ...(props.funding === undefined ? {} : { funding: props.funding }),
    ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
    ...(props.liquidationRead === undefined ? {} : { liquidation: props.liquidationRead }),
    ...(props.quote === undefined ? {} : { quote: props.quote })
  }))
  /**
   * 清算地图的现价：行情优先，没有就用库里那份清算快照的 `lastPrice`
   * （同一份快照里的档位与价天然对齐），并把快照时刻标在图下。
   */
  const mapSnapshot = props.liquidationRead?.state.state === 'available' ? props.liquidationRead.state.result : undefined
  const mapPrice = props.quote?.price ?? mapSnapshot?.lastPrice
  const mapAsOf = props.quote?.price === undefined ? mapSnapshot?.asOf : undefined
  /**
   * 用了库里那份（不是实时）时，灯给**琥珀**并标时刻（用户 2026-12-14：绿灯 + 未接是骗人；
   * 同理「库回退的旧数据」也不该是一颗绿到底的灯）。
   */
  const sections = mapAsOf === undefined
    ? rawSections
    : {
        ...rawSections,
        dials: { ...rawSections.dials, tone: rawSections.dials.tone === 'bad' ? ('bad' as const) : ('warn' as const) },
        map: { ...rawSections.map, tone: rawSections.map.tone === 'bad' ? ('bad' as const) : ('warn' as const) }
      }
  const liquidationNote = props.positioning === undefined ? undefined : positioningLiquidationNote(props.positioning)
  const liquidationNoteText = liquidationNote === undefined
    ? undefined
    : liquidationNote === 'noHit'
      ? text.liquidationVerdictNoHit
      : liquidationNote === 'unreadable'
        ? text.liquidationVerdictUnreadable
        : text.liquidationVerdictInsufficient

  // 时间一律走壳的统一格式化（跟读者设置时区）：桶的起止、热力图的列头都不许自己拼 ISO。
  
  /**
   * 顶部横幅（用户 2026-12-09）：只列「特别要说的」，没有就整块不渲染。
   * 红＝读失败/严重风险；琥珀＝降级或旧数据。正常态不出绿条（常驻绿灯是禁止的）。
   */
  const notices: { tone: 'bad' | 'warn' | 'info'; text: string }[] = []
  const positioningReload = props.positioning?.state === 'unavailable' ? props.positioning.onReload : undefined
  if (props.positioning?.state === 'unavailable') notices.push({ tone: 'bad', text: text.bannerPositioningFailed })
  if (props.asset !== 'btc') notices.push({ tone: 'info', text: text.bannerAssetNotice })
  const extrasAsOf = props.extras?.asOf
  if (extrasAsOf !== undefined) {
    const age = Date.now() - Date.parse(extrasAsOf)
    if (Number.isFinite(age) && age > 8 * 60 * 60 * 1000) notices.push({ tone: 'warn', text: text.bannerStaleExtras })
  }
  const shownNotices = notices.slice(0, 2)
  const hiddenNotices = notices.length - shownNotices.length

  return (
    <DerivativesUiProvider runtime={props.ui}>
    <div className="mi-cockpit-drawer">
      {/* 没有特别事项时整块不渲染（不占高度、不留空）。 */}
      {notices.length === 0 ? null : (
        <div className="mi-cockpit-drawer__banners" data-cockpit-banners="1">
          {shownNotices.map((notice) => (
            <p key={notice.text} className={`mi-cockpit-drawer__banner mi-cockpit-drawer__banner--${notice.tone}`}
              data-banner-tone={notice.tone} role="status">
              {/* 形状区分，不只靠颜色：红=圆叹号，琥珀=三角，蓝=信息圆点。 */}
              {notice.tone === 'bad' ? <CircleAlert aria-hidden="true" size={14} /> : null}
              {notice.tone === 'warn' ? <TriangleAlert aria-hidden="true" size={14} /> : null}
              {notice.tone === 'info' ? <Info aria-hidden="true" size={14} /> : null}
              <span>{notice.text}</span>
              {notice.tone === 'bad' && positioningReload !== undefined ? (
                <button type="button" className="mi-cockpit-drawer__banner-action" onClick={positioningReload}>
                  {text.bannerRetry}
                </button>
              ) : null}
            </p>
          ))}
          {hiddenNotices <= 0 ? null : (
            <p className="mi-cockpit-drawer__banner mi-cockpit-drawer__banner--warn" data-banner-tone="more" role="status">
              {text.bannerMore.replace('{count}', String(hiddenNotices))}
            </p>
          )}
        </div>
      )}
      {/* 锚点导航整块已按用户 2026-12-09 的要求删除：段与段直接排下去，只保留 id 作跳转目标。 */}

      {/* 锚点导航：跳转用真实链接（键盘与读屏都能用），当前那一段用 `aria-current` 标出来。 */}


      <Section id="dials" title={text.anchorDials} how={text.sectionDials} tone={sections.dials.tone} lightText={cockpitSectionLightText(text, sections.dials)}>
        {/* 三只表放大：读数与卡面**同一份 view**（同一个 `cockpitCardInputs` + `cockpitCardView`）。
            抽屉里不取序列、不判 available、不自己乘除——两处各算一套就会给出两个数。 */}
        <DialsRow view={view} text={text} />
      </Section>
      <Section id="map" title={text.anchorMap} how={text.sectionMapHow} tone={sections.map.tone} lightText={cockpitSectionLightText(text, sections.map)}>
        {/* 图里那条现价线也只认行情快照那份：拿清算快照的 `lastPrice` 画，会跟卡面出现两个现价。 */}
        {/*
          现价三级回退（2026-12-14 用户：「清算地图也没了」）：① 实时行情；② 库里最后一份清算快照的
          `lastPrice`（标明时刻）；③ 都没有才写未接。库里那份与档位本来就是同一份快照，天然对齐。
        */}
        <MapChart
          levels={props.liquidationRead?.state.state === 'available' ? props.liquidationRead.state.result.levels : []}
          lastPrice={mapPrice}
          text={text} />
        {mapAsOf === undefined ? null : (
          <p className="mi-cockpit-drawer__extras-caption" data-cockpit-map-asof={mapAsOf}>
            {text.snapshotAsOf.replace('{time}', formatTime(mapAsOf, 'minute'))}
          </p>
        )}
      </Section>

      <Section id="heatmap" title={text.anchorHeatmap} how={text.sectionHeatmapHow} tone={sections.heatmap.tone} lightText={cockpitSectionLightText(text, sections.heatmap)}>
        <HeatmapChart extras={props.extras ?? cockpitExtrasUnavailable} text={text} formatTime={formatTime}
          {...(props.quote === undefined ? {} : { quote: props.quote })} />
      </Section>

      {/* 爆仓历史柱与实时爆仓列表**并排**（用户 2026-12-09）：左 55% / 右 45%，
          两栏顶部对齐、块头同基线；窄到 768 仍并排，右栏列表按列宽自行精简。 */}
      <div className="mi-cockpit-drawer__pair" data-cockpit-pair="liquidation">
        <Section id="liquidations" title={text.anchorLiquidationBars} how={text.sectionLiquidationBarsHow} tone={sections.liquidations.tone} lightText={cockpitSectionLightText(text, sections.liquidations)}>
          <BarsChart extras={props.extras ?? cockpitExtrasUnavailable} text={text} formatTime={formatTime} />
        </Section>
        <Section id="orders" title={text.anchorOrders} how={text.sectionOrdersHow} tone={sections.orders.tone} lightText={cockpitSectionLightText(text, sections.orders)}>
          <OrdersList extras={props.extras ?? cockpitExtrasUnavailable} text={text} />
        </Section>
      </div>
      {/*
        * 持仓名义额 + 资金费率：**直接复用页面那张图**（用户 2026-12-09：「持仓你就用外面的持仓卡片就行了」）。
        * 同一组件、同一份 hook 数据，抽屉里不再自绘第二套；宽度由容器给（图本身 `width: 100%`）。
        */}
      <Section id="series" title={text.sectionSeries} how={text.sectionSeriesHow} info tone={sections.series.tone} lightText={cockpitSectionLightText(text, sections.series)}
        /* 7 天 / 24 小时切换搬到段头右侧（用户 2026-12-10）：嵌入卡自带的那行卡头已经去掉，
           切换仍是同一个组件、同一份 `window` 状态，不新造第二个控件。 */
        action={props.positioningText === undefined
          ? undefined
          : <WindowTabs window={props.window} onWindowChange={props.onWindowChange} text={props.positioningText} />}>
        {/*
          * **整张持仓卡原样搬进来**（用户 2026-12-09：「这个卡片一模一样搬」）：
          * 左列 BTC/ETH 两块摘要、持仓名义额双线、资金费率 8h 柱、x 轴时刻——全是页面那一份实现。
          * 嵌入模式（2026-12-10）不再画它自带的那行卡头（绿点 +「永续持仓与资金费率 · Binance USDT 永续」
          * + 观测时间）：段头已有一行标题、读时刻页头已有，两行标题说的是同一件事。
          */}
        {props.positioning !== undefined && props.funding !== undefined && props.positioningText !== undefined
          ? <PositioningPanel variant="embedded" ui={props.ui} readRuntime={props.readRuntime} onOpenSources={openIntelligenceSourcesSettings}
              positioning={props.positioning}
              funding={props.funding}
              window={props.window}
              onWindowChange={props.onWindowChange}
              text={props.positioningText}
              /* 卡头灯算的是**这张卡的四路源**：多空比与足迹的行不在这里画（抽屉各自成段），
                 但它们的读数要交给卡，否则灯会把「没画这一行」误判成「没接入」而常亮黄。 */
              {...(props.ratio === undefined ? {} : { ratioState: props.ratio })}
              {...(props.footprint === undefined ? {} : { footprintState: props.footprint })} />
          : <p className="mi-cockpit-drawer__gap" data-cockpit-gap="series">{text.notConnected}</p>}
      </Section>
      <Section id="ratios" title={text.anchorRatios} how={text.sectionRatiosHow} tone={sections.ratios.tone} lightText={cockpitSectionLightText(text, sections.ratios)}>
        {/* 复用页面那一张：同一个组件、同一份结果，抽屉里不另画一遍。 */}
        {props.ratio?.state.state === 'available' && props.positioningText !== undefined
          && props.ratioAsset !== undefined && props.onRatioAssetChange !== undefined
          ? <PositioningRatioChart result={props.ratio.state.result} text={props.positioningText}
              asset={props.ratioAsset} onAssetChange={props.onRatioAssetChange} compact />
          : <p className="mi-cockpit-drawer__gap">{text.notConnected}</p>}
      </Section>
            {/* 成交密集带与巨鲸持仓并排（用户 2026-12-09）：左 60% / 右 40%，块头同基线。 */}
      <div className="mi-cockpit-drawer__pair" data-cockpit-pair="footprint">
  <Section id="footprint" title={text.anchorFootprint} how={text.sectionFootprintHow} tone={sections.footprint.tone} lightText={cockpitSectionLightText(text, sections.footprint)}
            action={footprintAvailable ? (
              <span className="mi-cockpit-drawer__footprint-toggle">
                <span>{props.positioningText!.liquidationToggle}</span>
                <Switch size="small" checked={liquidationOn} aria-label={props.positioningText!.liquidationToggle}
                  onChange={(next) => { props.liquidation?.setEnabled(next) }} />
              </span>
            ) : undefined}>
          {/* 成交密集带：复用页面上那张图与宿主已读好的那一份结果，抽屉里一次请求都不发。
              数据没读到就写「未接」——不画空轴、不补 0，空轴会被读成「这一带没有成交」。 */}
          {footprintAvailable
            ? <>
                <PositioningFootprintChart result={footprintReading!} asset={props.asset}
                  text={props.positioningText!} liquidationBands={bands} />
              </>
            : <p className="mi-cockpit-drawer__gap" data-cockpit-gap="footprint">{text.notConnected}</p>}
          {/* 清算层自己没读到：给具名的一句，不画一层空的带，也不消失得不留话。 */}
          {footprintAvailable && liquidationOn && props.liquidation?.state.state !== 'available'
            ? <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation">{text.notConnected}</p>
            : null}
        </Section>
  <Section id="whales" title={text.anchorWhale} how={text.sectionWhaleHow} tone={sections.whales.tone} lightText={cockpitSectionLightText(text, sections.whales)}>
          <WhaleChart extras={props.extras ?? cockpitExtrasUnavailable} text={text} />
        </Section>
      </div>

      

      <section className="mi-cockpit-drawer__source" aria-label={text.sourceTitle}>
        <h3>{text.sourceTitle}</h3>
        {/* 来源 → 口径顺序：先说这一屏的数从哪来，再说哪两块是估算。 */}
        <p data-source-venues="1">{text.sourceVenues}</p>
        <p>{text.sourceBands}</p>
      </section>
    </div>
    </DerivativesUiProvider>
  )
}

/**
 * 两条腿都从宿主那份状态里取：任一条读不到就交给图去写「未接」，不拿空数组当 0。
 * 这里不读数据、不发请求——数据是页面上那两个 hook 的结果，抽屉只显示。
 */
function seriesLegs(props: CockpitDrawerSectionsProps): Readonly<{
  oi: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]
  funding: readonly Readonly<{ observedAt: string; ratePercent: number }>[]
}> | undefined {
  const positioning = props.positioning
  const funding = props.funding
  if (positioning === undefined || positioning.state !== 'available') return undefined
  const oi = props.asset === 'eth' ? positioning.eth : positioning.btc
  const series = funding?.state === 'available' || funding?.state === 'partial'
    ? (props.asset === 'eth' ? funding.eth : funding.btc)
    : undefined
  if (series === undefined) return undefined
  return { oi, funding: series }
}

/**
 * 强平判定一行：直接读宿主那份 `positioning`（与页面同一份判定），不另算。
 * 三种结果分开：命中 / 没有命中 / 读不到——「没有命中」不许写成 0，也不许拿旧数顶。
 */
function liquidationLine(props: CockpitDrawerSectionsProps, text: CockpitDrawerText): string {
  const positioning = props.positioning
  if (positioning === undefined || positioning.state !== 'available') return text.notConnected
  const pool = props.ratioAsset === 'eth' ? positioning.eth : positioning.btc
  const latest = pool.at(-1)
  if (latest === undefined) return text.notConnected
  // 判定结果没有暴露命中列表时**不许写「没有命中」**——那会把「判不了」说成「确实没有」。
  const marks = (positioning as unknown as { liquidationMarks?: readonly unknown[] }).liquidationMarks
  if (!Array.isArray(marks)) return text.notConnected
  if (marks.length === 0) return text.liquidationNone
  return text.liquidationHit.replace('{count}', String(marks.length))
}

/**
 * 清算层参考带：只在宿主那份 liquidation 读到了才给（默认关 → 宿主不读 → 这里是空）。
 * 档宽按资产，与足迹图同一把尺。
 */
function footprintBands(props: CockpitDrawerSectionsProps): ReturnType<typeof liquidationOverlayBands> {
  if (props.ratioAsset === undefined || props.liquidation?.state.state !== 'available') return []
  const levels = props.liquidation.state.result.levels
  if (levels.length === 0) return []
  return liquidationOverlayBands(levels, footprintDensityPolicy.bandWidth[props.ratioAsset])
}

/** 一段：小标题 + 「怎么看」 + 图体（第 4 阶段往里填）。 */
function Section(props: Readonly<{
  id: string
  title: string
  how: string
  /** 这一段自己的数据联通情况（`cockpitSectionTone` 按 state 算，渲染层不猜）。 */
  tone: CardStatusLightTone
  /** 那颗灯的句子：按原因分（读失败带原因码 / 没启用 / 这段时间没有 / 都未接）。 */
  lightText: string
  /** 段头行右侧的动作（如「清算层」开关），与标题同一行、右对齐。 */
  action?: React.ReactNode
  /**
   * 把「怎么看」收进标题右侧那颗 ⓘ（用户 2026-11-10 的界面通则：解释性文字进浮层，
   * 触发器放在小标题之后）。正文只留标题与图——双轴图那段按这条处理（2026-12-09）。
   */
  info?: boolean
  children?: React.ReactNode
}>): React.JSX.Element {
  const resolveText = useProductTextKey()
  return (
    <section id={`cockpit-${props.id}`} className="mi-cockpit-drawer__section" data-cockpit-section={props.id}>
      <header className="mi-cockpit-drawer__section-head">
        {/*
          ⓘ 在标题**左边**（用户 2026-12-09 改口，覆盖此前「放右边」）：所有描述性文字默认不可见，
          悬停/聚焦才弹出；正文只留小标题与图。图例不算描述性文字，仍留在图内/图下。
        */}
        <Popover
          content={<span>{props.how}</span>}
          trigger={(triggerProps) => (
            <IconButton
              {...triggerProps}
              ariaLabelKey="pages.intelligence.portal.dashboard.cockpitDrawer.sectionInfoAria"
              icon={Info}
              onSelect={() => undefined}
              resolveText={resolveText}
              size="sm"
              variant="plain" />
          )} />
        <h3>{props.title}</h3>
        {/* 标题右侧 6px 一颗灯（用户 2026-12-10）：这一段自己的联通情况；颜色只是第二信号，
            读屏靠 `aria-label` 的状态词，悬停给 Tooltip（都由共享件给）。 */}
        <CardStatusLight tone={props.tone} text={props.lightText} />
        {props.action === undefined ? null : <span className="mi-cockpit-drawer__section-action">{props.action}</span>}
      </header>
      <div className="mi-cockpit-drawer__slot" data-cockpit-slot={props.id}>
        {props.children}
      </div>
    </section>
  )
}
