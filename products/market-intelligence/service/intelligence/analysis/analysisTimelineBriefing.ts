/**
 * 日报那一行（架构师 2026-12-04 签）：**不是分析行**。
 *
 * 从 `analysisTimelineService` 抽出来的原因只有体积（那份文件贴着行数门禁），判据原样。
 *
 * 它没有组、没有运行——`eventGroupId` 与 `analysisRunId` 都是 null，身份只在 `briefingRef`
 * （一期一条，不带 locale）。单独一个类型而不是把 `RendererTimelineEntry` 放宽：分析行「必须有组」
 * 是时间轴、详情、快照读取三面共同依赖的假设，放宽到全仓就会把它们一起搞松。
 */
export type RendererBriefingEntry = Readonly<{
  id: string
  kind: 'briefing'
  status: 'published' | 'failed'
  occurredAt: string
  eventGroupId: null
  analysisRunId: null
  summaryRef: null
  safeTitle: string
  safeExcerpt: string | null
  version: 1
  runKey: string
  /** 分类：渲染层据此取徽记（`dailyBriefing` → 🐰 卯兔）。 */
  category: 'dailyBriefing'
  briefingRef: Readonly<{ editionDate: string; periodId: string }>
  /** 失败那一期的具名原因码；界面句子从日报文案表取，裸码不上屏。 */
  failureCode: string | null
}>

/**
 * 日报的只读投影 → 时间轴那一行。
 *
 * 三条硬约束都落在这里：**一期一条**（行 id 由日期+期号决定，重新生成就地更新同一行）；
 * **不造假组 id**（组与运行都是 null）；**失败行只透传码**（句子归日报文案表）。
 */
export function rendererBriefingEntryOf(
  row: Readonly<{ periodId: string; date: string; status: 'ready' | 'failed'; failedReason?: string; completedAt: string; /** 那一版的导读；没有就不画那一行。 */ lede?: string }>
): RendererBriefingEntry {
  return Object.freeze({
    id: `briefing:${row.date}:${row.periodId}`,
    kind: 'briefing' as const,
    status: row.status === 'failed' ? 'failed' as const : 'published' as const,
    occurredAt: row.completedAt,
    eventGroupId: null,
    analysisRunId: null,
    summaryRef: null,
    safeTitle: row.periodId,
    safeExcerpt: row.lede === undefined || row.lede.trim() === '' ? null : row.lede.trim(),
    version: 1 as const,
    runKey: `briefing:${row.date}:${row.periodId}`,
    category: 'dailyBriefing' as const,
    briefingRef: Object.freeze({ editionDate: row.date, periodId: row.periodId }),
    failureCode: row.status === 'failed' ? (row.failedReason ?? null) : null
  })
}
