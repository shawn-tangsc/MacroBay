import type { CockpitDrawerText } from './cockpitText'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { OpenInterestWindow } from '../../../../contracts/openInterestHistory'
import { CockpitDualAxisChart } from './CockpitDualAxisChart'
import { PositioningRatioChart } from '../positioning/PositioningRatioChart'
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
  liquidation?: ReturnType<typeof useDashboardLiquidationOverlay>
  ratioAsset?: 'btc' | 'eth'
  onRatioAssetChange?: (asset: 'btc' | 'eth') => void
}>

const ANCHORS = [
  { id: 'dials', key: 'anchorDials' },
  { id: 'series', key: 'anchorSeries' },
  { id: 'ratios', key: 'anchorRatios' },
  { id: 'footprint', key: 'anchorFootprint' },
  { id: 'liquidation', key: 'anchorLiquidation' }
] as const

export function CockpitDrawerSections(props: CockpitDrawerSectionsProps): React.JSX.Element {
  const { text } = props
  return (
    <div className="mi-cockpit-drawer">
      {/* 锚点导航：跳转用真实链接，键盘与读屏都能用；滚动高亮在第 4 阶段接上。 */}
      <nav className="mi-cockpit-drawer__nav" aria-label={text.navLabel}>
        {ANCHORS.map((anchor) => (
          <a key={anchor.id} href={`#cockpit-${anchor.id}`}>{text[anchor.key]}</a>
        ))}
      </nav>

      <Section id="dials" title={text.anchorDials} how={text.sectionDials} />
      <Section id="series" title={text.sectionSeries} how={text.sectionSeriesHow}>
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
              asset={props.ratioAsset} onAssetChange={props.onRatioAssetChange} />
          : <p className="mi-cockpit-drawer__gap">{text.notConnected}</p>}
      </Section>
      <Section id="footprint" title={text.anchorFootprint} how={text.sectionFootprintHow} />
      <Section id="liquidation" title={text.anchorLiquidation} how={text.sectionLiquidationHow} />

      <section className="mi-cockpit-drawer__source" aria-label={text.sourceTitle}>
        <h3>{text.sourceTitle}</h3>
        <p>{text.sourceBands}</p>
        <p>{text.sourceFrozen}</p>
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

/** 一段：小标题 + 「怎么看」 + 图体（第 4 阶段往里填）。 */
function Section(props: Readonly<{ id: string; title: string; how: string; children?: React.ReactNode }>): React.JSX.Element {
  return (
    <section id={`cockpit-${props.id}`} className="mi-cockpit-drawer__section" data-cockpit-section={props.id}>
      <header className="mi-cockpit-drawer__section-head">
        <h3>{props.title}</h3>
        <p>{props.how}</p>
      </header>
      <div className="mi-cockpit-drawer__slot" data-cockpit-slot={props.id}>
        {props.children}
      </div>
    </section>
  )
}
