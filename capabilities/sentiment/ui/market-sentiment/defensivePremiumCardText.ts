import type { FearGreedSnapshotBucket } from '../../contracts/fearGreedQueryContracts'
import { sentimentText, type SentimentTextLanguage } from '../../i18n/tables'

/**
 * 恐惧与防跌溢价卡的文案形状：卡面只认这一份；文案来自包内 i18n（与产品原键同路径）。
 */
export type DefensivePremiumCardText = {
  title: string
  titleInfoLabel: string
  fearGreed: {
    name: string
    axis: string
    asOf: string
    buckets: Record<FearGreedSnapshotBucket, string>
    infoLabel: string
    info: { volatility: string; percentile: string; percentileInsufficient: string }
  }
  skew: {
    name: string
    notConnected: string
    empty: string
    infoLabel: string
    openSourceAria: string
    info: { definition: string; relative: string; since: string }
    asOf: string
    unit: string
    axis: string
    direction: { window: string; steeper: string; flatter: string; flat: string }
    unavailable: { connection: string; source: string; read: string }
  }
  chart: { fearGreedAria: string; skewAria: string; fearGreedSummary: string; skewSummary: string }
  volatility: { legendFearGreed: string; legendVix: string; note: string; chartAria: string; baselineLine: string; cardLine: string }
  dvol: { label: string; eth: string; asOf: string; withDay: string; unavailable: string }
  stale: { pill: string; stopsAt: string }
  action: { refresh: string; enable: string; viewSource: string }
  loading: string
  empty: string
}

export function defensivePremiumCardText(language: SentimentTextLanguage): DefensivePremiumCardText {
  const dashboard = sentimentText[language].pages.intelligence.portal.dashboard
  const text = dashboard.defensivePremium
  return {
    title: text.title,
    titleInfoLabel: text.titleInfoLabel,
    fearGreed: {
      name: text.fearGreed.name,
      axis: text.fearGreed.axis,
      asOf: text.fearGreed.asOf,
      buckets: dashboard.fearGreed.buckets,
      infoLabel: text.fearGreed.infoLabel,
      info: text.fearGreed.info
    },
    skew: text.skew,
    chart: text.chart,
    volatility: text.volatility,
    dvol: text.dvol,
    stale: text.stale,
    action: text.action,
    loading: dashboard.fearGreed.loading,
    empty: dashboard.fearGreed.empty
  }
}
