import type { CockpitDrawerText } from './cockpitText'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { OpenInterestWindow } from '../../../../contracts/openInterestHistory'
import { useEffect, useRef, useState } from 'react'

import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { Switch } from 'antd'
import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

import { CockpitDualAxisChart } from './CockpitDualAxisChart'
import { CockpitDrawerDials } from './CockpitDrawerDials'
import {
  CockpitLiquidationBars, CockpitLiquidationOrders, CockpitLiquidationHeatmapView, CockpitLiquidationMap,
  CockpitWhalePositions
} from './CockpitDrawerExtras'
import type { CockpitExtraProps } from './cockpitExtraData'
import { cockpitExtrasUnavailable } from '../../../shared/ipc/intelligenceCockpitExtrasClient'
import { cockpitCardInputs, cockpitCardView } from './cockpitCardData'
import { PositioningRatioChart } from '../positioning/PositioningRatioChart'
import { PositioningFootprintChart } from '../positioning/PositioningFootprintChart'
import { liquidationOverlayBands } from '../positioning/positioningFootprintModel'
import { footprintDensityPolicy } from '../../../../contracts/footprintDensity'
import { footprintLiquidationBands } from '../positioning/positioningFootprintModel'
import { positioningLiquidationNote } from '../positioning/positioningLiquidationNote'
import type { CockpitLiquidationSource } from './cockpitCardSources'
import type { useDashboardRatio } from '../../../pages/intelligence/useDashboardRatio'
import type { useDashboardFootprint } from '../../../pages/intelligence/useDashboardFootprint'
import type { useDashboardLiquidationOverlay } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import type { PositioningPanelText } from '../positioning/positioningText'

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
  /** 第 ⑥–⑧ 段的三块数据（一次读、一个 asOf，三块各自三态）。 */
  extras?: CockpitExtraProps
  ratioAsset?: 'btc' | 'eth'
  onRatioAssetChange?: (asset: 'btc' | 'eth') => void
}>

const ANCHORS = [
  /* 顺序＝故事线（2026-12-09）：先危险 → 再有没有被强平 → 再钱流 → 再谁在做 → 再成本与巨鲸。 */
  { id: 'dials', key: 'anchorDials' },
  { id: 'map', key: 'anchorMap' },
  { id: 'heatmap', key: 'anchorHeatmap' },
  { id: 'liquidation', key: 'anchorLiquidation' },
  { id: 'liquidations', key: 'anchorLiquidationBars' },
  { id: 'orders', key: 'anchorOrders' },
  { id: 'series', key: 'anchorSeries' },
  { id: 'ratios', key: 'anchorRatios' },
  { id: 'footprint', key: 'anchorFootprint' },
  { id: 'whales', key: 'anchorWhale' }
] as const

/** 页头那行「N 段 · 数据 … 更新」的 N：由锚点表长度派生，加一段不会忘记改页头。 */
export const COCKPIT_DRAWER_SECTION_COUNT = ANCHORS.length

export function CockpitDrawerSections(props: CockpitDrawerSectionsProps): React.JSX.Element {
  const { text } = props
  // 时间一律走壳的统一格式化（跟读者设置时区）：桶的起止、热力图的列头都不许自己拼 ISO。
  const formatTime = useShellTimeFormat()
  /**
   * 锚点高亮（2026-12-09）：当前读到哪一段，导航上那颗就点亮。
   *
   * 两条来路，都落在同一个 `active` 上：
   * - **点导航**：立刻点亮并聚焦到那一段（读屏跟着跳，不只有视觉位移）；
   * - **滚动**：`IntersectionObserver` 认出哪一段在视口里，交给同一份状态。
   *
   * 没有 `IntersectionObserver` 的环境（老运行时、用例里）就只有点击这一条——不报错、不假亮。
   */
  const [active, setActive] = useState<string>(ANCHORS[0]!.id)
  const navRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const sections = ANCHORS
      .map((anchor) => navRef.current?.ownerDocument.getElementById(`cockpit-${anchor.id}`))
      .filter((node): node is HTMLElement => node !== null)
    if (sections.length === 0) return
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      const id = visible?.target.getAttribute('data-cockpit-section')
      if (id !== null && id !== undefined) setActive(id)
    }, { rootMargin: '-20% 0px -60% 0px', threshold: [0, 0.25, 0.5, 1] })
    for (const node of sections) observer.observe(node)
    return () => { observer.disconnect() }
  }, [])

  const jumpTo = (id: string): void => {
    setActive(id)
    const target = navRef.current?.ownerDocument.getElementById(`cockpit-${id}`)
    if (target === null || target === undefined) return
    // 段本身可聚焦一次：读屏与键盘跟着跳过去，而不是只有画面滚了一下。
    target.setAttribute('tabindex', '-1')
    target.focus({ preventScroll: true })
    target.scrollIntoView?.({ block: 'start' })
  }
  // 收窄一次、给下面两处用：`props.footprint?.state.result` 在 JSX 里 TS 追不到判别式。
  const footprintReading = props.footprint?.state.state === 'available' ? props.footprint.state.result : undefined
  const footprintAvailable = footprintReading !== undefined && props.positioningText !== undefined
  const liquidationOn = props.liquidation?.enabled === true
  // 清算层只在真的读到档位时才叠；开关关着、或这一层读不到，就按原价轴画（不是画一条空带）。
  const bands = liquidationOn && props.liquidation?.state.state === 'available'
    ? footprintLiquidationBands(props.liquidation.state.result, props.asset)
    : []
  // 卡面那份读数（同一份输入、同一个派生函数）：三只表放大读它，不另算。
  const view = cockpitCardView(cockpitCardInputs({
    asset: props.asset,
    ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
    ...(props.funding === undefined ? {} : { funding: props.funding }),
    ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
    ...(props.liquidationRead === undefined ? {} : { liquidation: props.liquidationRead })
  }))
  const liquidationNote = props.positioning === undefined ? undefined : positioningLiquidationNote(props.positioning)
  // 判定**只有一套**（`positioningLiquidationNote`，与卡面脚注同源），但措辞按段内不重复标题：
  // 这一段的小标题就是「强平判定」，结论行若再把四个字念一遍，读者看到的是两行说同一件事（真机 2026-12-09）。
  const liquidationNoteText = liquidationNote === undefined
    ? undefined
    : liquidationNote === 'noHit'
      ? text.liquidationVerdictNoHit
      : liquidationNote === 'unreadable'
        ? text.liquidationVerdictUnreadable
        : text.liquidationVerdictInsufficient
  return (
    <div className="mi-cockpit-drawer">
      {/* 锚点导航：跳转用真实链接（键盘与读屏都能用），当前那一段用 `aria-current` 标出来。 */}
      <nav className="mi-cockpit-drawer__nav" aria-label={text.navLabel} ref={navRef}>
        {ANCHORS.map((anchor) => (
          <a key={anchor.id} href={`#cockpit-${anchor.id}`}
            aria-current={active === anchor.id ? 'true' : undefined}
            data-cockpit-anchor={anchor.id}
            onClick={(event) => { event.preventDefault(); jumpTo(anchor.id) }}>{text[anchor.key]}</a>
        ))}
      </nav>

      <Section id="dials" title={text.anchorDials} how={text.sectionDials}>
        {/* 三只表放大：读数与卡面**同一份 view**（同一个 `cockpitCardInputs` + `cockpitCardView`）。
            抽屉里不取序列、不判 available、不自己乘除——两处各算一套就会给出两个数。 */}
        <CockpitDrawerDials view={view} text={text} />
      </Section>
      <Section id="map" title={text.anchorMap} how={text.sectionMapHow}>
        <CockpitLiquidationMap
          levels={props.liquidationRead?.state.state === 'available' ? props.liquidationRead.state.result.levels : []}
          lastPrice={props.liquidationRead?.state.state === 'available' ? props.liquidationRead.state.result.lastPrice : undefined}
          text={text} />
      </Section>

      <Section id="heatmap" title={text.anchorHeatmap} how={text.sectionHeatmapHow}>
        <CockpitLiquidationHeatmapView extras={props.extras ?? cockpitExtrasUnavailable} text={text} formatTime={formatTime} />
      </Section>

      <Section id="liquidation" title={text.anchorLiquidation} how={text.sectionLiquidationHow}>
        {/* 判定结论与卡面同一份投影、同一套互斥判据（`positioningLiquidationNote`）：
            两个地方各算一套，就会对同一天给出两个结论。这里只说结论，数字在图与卡面。 */}
        {liquidationNoteText === undefined
          ? <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-verdict">{text.notConnected}</p>
          : <p className="mi-cockpit-drawer__verdict" data-liquidation-note={liquidationNote} role="status">
              {liquidationNoteText}
            </p>}
      </Section>

      <Section id="liquidations" title={text.anchorLiquidationBars} how={text.sectionLiquidationBarsHow}>
        <CockpitLiquidationBars extras={props.extras ?? cockpitExtrasUnavailable} text={text} formatTime={formatTime} />
      </Section>
      <Section id="orders" title={text.anchorOrders} how={text.sectionOrdersHow}>
        <CockpitLiquidationOrders extras={props.extras ?? cockpitExtrasUnavailable} text={text} />
      </Section>
      <Section id="series" title={text.sectionSeries} how={text.sectionSeriesHow} info>
        <CockpitDualAxisChart
          {...(seriesLegs(props) ?? { oi: [], funding: [] })}
          window={props.window}
          text={{ notConnected: text.notConnected, oiLabel: text.anchorSeries, fundingLabel: text.anchorFunding }}
        />
      </Section>
      <Section id="ratios" title={text.anchorRatios} how={text.sectionRatiosHow}>
        {/* 复用页面那一张：同一个组件、同一份结果，抽屉里不另画一遍。 */}
        {props.ratio?.state.state === 'available' && props.positioningText !== undefined
          && props.ratioAsset !== undefined && props.onRatioAssetChange !== undefined
          ? <PositioningRatioChart result={props.ratio.state.result} text={props.positioningText}
              asset={props.ratioAsset} onAssetChange={props.onRatioAssetChange} compact />
          : <p className="mi-cockpit-drawer__gap">{text.notConnected}</p>}
      </Section>
      <Section id="footprint" title={text.anchorFootprint} how={text.sectionFootprintHow}>
        {/* 成交密集带：复用页面上那张图与宿主已读好的那一份结果，抽屉里一次请求都不发。
            数据没读到就写「未接」——不画空轴、不补 0，空轴会被读成「这一带没有成交」。 */}
        {footprintAvailable
          ? <>
              <div className="mi-cockpit-drawer__footprint-row">
                <span className="mi-cockpit-drawer__footprint-toggle">
                  <Switch size="small" checked={liquidationOn} aria-label={props.positioningText!.liquidationToggle}
                    onChange={(next) => { props.liquidation?.setEnabled(next) }} />
                  <span>{props.positioningText!.liquidationToggle}</span>
                </span>
              </div>
              <PositioningFootprintChart result={footprintReading!} asset={props.asset}
                text={props.positioningText!} liquidationBands={bands} />
            </>
          : <p className="mi-cockpit-drawer__gap" data-cockpit-gap="footprint">{text.notConnected}</p>}
        {/* 清算层自己没读到：给具名的一句，不画一层空的带，也不消失得不留话。 */}
        {footprintAvailable && liquidationOn && props.liquidation?.state.state !== 'available'
          ? <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation">{text.notConnected}</p>
          : null}
      </Section>
      <Section id="whales" title={text.anchorWhale} how={text.sectionWhaleHow}>
        <CockpitWhalePositions extras={props.extras ?? cockpitExtrasUnavailable} text={text} />
      </Section>

      <section className="mi-cockpit-drawer__source" aria-label={text.sourceTitle}>
        <h3>{text.sourceTitle}</h3>
        {/* 来源 → 口径顺序：先说这一屏的数从哪来，再说哪两块是估算。 */}
        <p data-source-venues="1">{text.sourceVenues}</p>
        <p>{text.sourceBands}</p>
      </section>
    </div>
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
        <h3>{props.title}</h3>
        {props.info === true
          ? (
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
            )
          : null}
        {props.info === true ? null : <p>{props.how}</p>}
      </header>
      <div className="mi-cockpit-drawer__slot" data-cockpit-slot={props.id}>
        {props.children}
      </div>
    </section>
  )
}
