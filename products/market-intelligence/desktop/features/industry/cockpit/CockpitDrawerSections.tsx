import type { CockpitDrawerText } from './cockpitText'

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
      <Section id="series" title={text.sectionSeries} how={text.sectionSeriesHow} />
      <Section id="ratios" title={text.anchorRatios} how={text.sectionRatiosHow} />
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
