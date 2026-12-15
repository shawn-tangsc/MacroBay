import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { MarketAnalysisRequestRefusalView } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 失败页上「请求被拒」那一栏（用户 2026-12-07：点下拉失败后，明细里一条都没有）。
 *
 * 三条纪律：
 * 1. **不是运行失败**：这些请求在创建运行之前就结束了，所以它们不冒充时间轴行、不进 `items`；
 * 2. **角标不同**：这里是一律「没跑起来」，与运行失败的「解析失败」区分开；
 * 3. 每行写清**哪一档 + 为什么**；码查不到就写带动作的兜底句，裸码不上屏。
 */
/** 角标那一句的文案键：与 `requestRefusals.badge` 同一个位置，调用方的解析器认得它。 */
const BADGE_LABEL_KEY = 'pages.intelligence.portal.analysisTimeline.requestRefusals.badge'

export type AnalysisRefusalsText = Readonly<{
  title: string
  /** 请求级码 → 人话；查不到走 `fallback`。 */
  rows: Readonly<Record<string, string>>
  fallback: string
}>

export function AnalysisRefusalsBlock(input: Readonly<{
  refusals: readonly MarketAnalysisRequestRefusalView[] | undefined
  text: AnalysisRefusalsText
  resolveText: (key: string) => string
  formatTime: (iso: string) => string
  moduleNameOf: (moduleId: string | null) => string
}>): ReactElement | null {
  const { refusals, text } = input
  if (refusals === undefined || refusals.length === 0) return null
  return <section className="mi-analysis-timeline__refusals" aria-label={text.title} data-refusals={refusals.length}>
    <p className="mi-analysis-timeline__state" data-refusal-badge>
      <StatusPill labelKey={BADGE_LABEL_KEY} resolveText={input.resolveText} tone="warn" />
    </p>
    {refusals.map((refusal) => <p className="mi-analysis-timeline__state" data-refusal={refusal.errorCode} key={refusal.id}>
      {input.formatTime(refusal.occurredAt)} · {input.moduleNameOf(refusal.moduleId)} ·{' '}
      {text.rows[refusal.errorCode] ?? text.fallback.replace('{code}', refusal.errorCode)}
    </p>)}
  </section>
}
