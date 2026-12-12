import type { ReactElement } from 'react'

/**
 * 殿详情里的「分析」与「触发来源」两块（用户 2026-12-12）。
 *
 * 用户原话：「你的分析有一大块呢？怎么没显示上去？还有触发的来源是什么？」——正文一直在库里
 * （`mi_analysis_summaries.payload_json.conclusion`），殿详情从没读过它。
 *
 * 四条规矩：
 * 1. **拿不到就整块不画**：`paragraphs` 空或全被跳过、「触发来源」翻不出人话，都不留空标题；
 * 2. **空段跳过、重复段跳过**：与上面已经画过的正文一模一样的那段不再画（同一句话说两遍）；
 * 3. **段与段之间留呼吸**：一段一 `<p>`，不把几千字堆成一坨；
 * 4. **触发来源照字段说，不印内部 id**：数据侧已翻成人话，这里只摆「标签 + 一句」。
 */
export const HALL_ANALYSIS_KEYS = {
  analysis: 'pages.intelligence.portal.dashboard.workLog.hall.analysisTitle',
  trigger: 'pages.intelligence.portal.dashboard.workLog.hall.triggerTitle'
} as const

export type HallAnalysisBodyInput = Readonly<{
  paragraphs: readonly string[]
  triggerReason?: string
}>

export function HallAnalysis(props: Readonly<{
  analysisBody?: HallAnalysisBodyInput
  /** 上面已经画过的正文（解读出稿那段）：一模一样的一段不再画第二遍。 */
  alreadyShownBody?: string
  resolveText: (key: string, params?: Record<string, string | number>) => string
}>): ReactElement | null {
  const body = props.analysisBody
  if (body === undefined) return null
  const seen = new Set<string>()
  const already = (props.alreadyShownBody ?? '').trim()
  const paragraphs = body.paragraphs
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => {
      if (paragraph === '' || seen.has(paragraph)) return false
      if (already !== '' && paragraph === already) return false
      seen.add(paragraph)
      return true
    })
  const trigger = body.triggerReason?.trim() ?? ''
  if (paragraphs.length === 0 && trigger === '') return null
  return (
    <>
      {paragraphs.length === 0 ? null : (
        <section className="zodiac-hall__analysis">
          <h4>{props.resolveText(HALL_ANALYSIS_KEYS.analysis)}</h4>
          {paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      )}
      {trigger === '' ? null : (
        <p className="zodiac-hall__trigger">
          <span>{props.resolveText(HALL_ANALYSIS_KEYS.trigger)}</span>
          {trigger}
        </p>
      )}
    </>
  )
}
