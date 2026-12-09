/**
 * 评分链的结构化日志：**失败不许静默**（用户 2026-12-08）。
 *
 * 一条 JSON 一行，带 marker 好检索；`undefined` 的字段整条不出现——「没这一项」与「空串」
 * 在排查时是两件事。失败类走 `warn`，其余走 `info`。
 */
export function logNewsSentimentScoring(fields: Readonly<Record<string, unknown>>): void {
  const payload = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
  const line = JSON.stringify(payload)
  const marker = String(fields.marker)
  if (marker.endsWith('.failed') || marker.endsWith('.truncated')) console.warn(line)
  else console.info(line)
}

/**
 * 每轮一行的结局日志（零候选也要打）：判了几条、花了几个调用、走的哪条通道、什么语言。
 *
 * 放在这里而不是评分服务里，是因为那段现在贴着 500 行门禁，而这只是同一份日志的另一种形状。
 */
export function logNewsSentimentScoringRound(input: Readonly<{
  channel: 'field' | 'json'
  language: string
  providerId?: string
  modelId?: string
  host?: string
  candidates: number
  scored: number
  unjudged: number
  failed: number
  modelCalls: number
  unscored: Readonly<Record<string, number>>
}>): void {
  logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring', ...input })
}
