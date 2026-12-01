import type { AnalysisPosterBadgeForRun } from './analysisPosterBadges'

/**
 * 时间轴行首那枚生肖徽记（用户 2026-11-30 定：十二生肖按来源一一对应，形状分圆/方/虚线圈）。
 *
 * 抽成独立组件是为了让时间轴那份文件回到体积门禁以内——徽记的取数（`analysisPosterBadgeForRun`）
 * 与管理规则都不在这里，这里只负责「没有徽记时留一个同宽的位」。
 */
export function AnalysisEntryBadge(input: Readonly<{ runBadge: AnalysisPosterBadgeForRun | undefined }>): React.ReactElement {
  const badge = input.runBadge?.badge
  return badge === undefined
    ? <span className="mi-analysis-timeline__badge" data-shape="none" aria-hidden="true" />
    : <span className="mi-analysis-timeline__badge" data-shape={badge.shape} aria-hidden="true"
        style={{ '--mi-badge-color': `var(${badge.colorToken})` } as React.CSSProperties}>
      <span className="mi-analysis-timeline__badge-glyph">{badge.emoji}</span>
    </span>
}
