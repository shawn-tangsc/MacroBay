import type { AnalysisPosterBadgeForRun } from './analysisPosterBadges'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'

/**
 * 时间轴行首那枚生肖徽记（用户 2026-11-30 定：十二生肖按来源一一对应，形状分圆/方/虚线圈）。
 *
 * 抽成独立组件是为了让时间轴那份文件回到体积门禁以内——徽记的取数（`analysisPosterBadgeForRun`）
 * 与管理规则都不在这里，这里只负责「没有徽记时留一个同宽的位」。
 *
 * 用户 2026-12-06：有真头像的生肖（酉鸡／卯兔）画那张图，其余仍画 emoji；
 * 图 **铺满盒子**、圆角与描边仍由盒子给（界面设计签字：图自己不切角、不额外留内边距）。
 */
export function AnalysisEntryBadge(input: Readonly<{ runBadge: AnalysisPosterBadgeForRun | undefined }>): React.ReactElement {
  const badge = input.runBadge?.badge
  /**
   * 只给**真认出这枚生肖**的行画图：判不出来那一档（虚线圈、`emoji` 为空）虽然有同一个 `key`，
   * 但不配生肖——拿钥匙去取图就会给「判不出来」的行贴一张鸡脸。
   */
  const image = badge === undefined || badge.emoji === '' ? undefined : analysisZodiacBadgeImageOf(input.runBadge!.key)
  return badge === undefined
    ? <span className="mi-analysis-timeline__badge" data-shape="none" aria-hidden="true" />
    : <span className="mi-analysis-timeline__badge" data-shape={badge.shape} aria-hidden="true"
        style={{ '--mi-badge-color': `var(${badge.colorToken})` } as React.CSSProperties}>
      {image === undefined
        ? <span className="mi-analysis-timeline__badge-glyph">{badge.emoji}</span>
        : <img src={image} alt="" />}
    </span>
}
