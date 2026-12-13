/**
 * How long one model call's prompt and raw answer are kept.
 *
 * 两条窗口（用户 2026-12-13 拍板，Chief 派）：
 * - **判读问答**（新闻线那六/七问）保留 30 天：详情页的「原始问答」折叠读的就是它们，删早了那一块
 *   就空了；
 * - **其余所有调用**保留 7 天：成功的调用本来就不再存原文（结果已经结构化进素材表与结论记录），
 *   留下的只是「调用了几次、多久、什么模型、什么状态」，排障窗口用不着更久。
 *
 * 另外还有一百兆字节的天花板，按实际压缩字节算（不是按天估算）：一次调用的题面大小不是常数，
 * 用「每天几 KB × 30」去推，提示词一改就对不上盘上的文件了。
 */
export const analysisIoRetentionPolicy = Object.freeze({
  /** 判读问答（新闻线）：详情页要读的那几行。 */
  interpretationKeepMs: 30 * 24 * 3_600_000,
  /** 其余调用：只留状态与耗时，排障窗口一周。 */
  otherKeepMs: 7 * 24 * 3_600_000,
  byteBudget: 100 * 1024 * 1024,
  /** Rows per statement: a first pass over a month of calls must not hold the write lock for long. */
  batchSize: 200
})

/** 两条窗口的截止时刻（UTC ISO，与列里存的一致）：早于它的那一类行该删。 */
export type AnalysisIoCutoffs = Readonly<{ interpretation: string; other: string }>

export function analysisIoCutoffs(nowMs: number): AnalysisIoCutoffs {
  return Object.freeze({
    interpretation: new Date(nowMs - analysisIoRetentionPolicy.interpretationKeepMs).toISOString(),
    other: new Date(nowMs - analysisIoRetentionPolicy.otherKeepMs).toISOString()
  })
}

/**
 * 一行日志：删了多少行、两条截止时刻、前后占多少字节。
 *
 * **只报数与时刻，不打印任何题面或答复内容**——这张表里存的正是那些东西。
 */
export function logAnalysisIoRetention(input: Readonly<{
  deletedInterpretation: number
  deletedOther: number
  cutoffs: AnalysisIoCutoffs
  bytesBefore: number
  bytesAfter: number
  log?: (line: string) => void
}>): void {
  const line = JSON.stringify({
    marker: 'ANALYSIS_IO_RETENTION',
    deletedInterpretation: input.deletedInterpretation,
    deletedOther: input.deletedOther,
    interpretationCutoff: input.cutoffs.interpretation,
    otherCutoff: input.cutoffs.other,
    bytesBefore: input.bytesBefore,
    bytesAfter: input.bytesAfter
  })
  ;(input.log ?? console.log)(line)
}
