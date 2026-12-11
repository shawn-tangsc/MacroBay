/**
 * 评分链的结构化日志：**失败不许静默**（用户 2026-12-08）。
 *
 * 一条 JSON 一行，带 marker 好检索；`undefined` 的字段整条不出现——「没这一项」与「空串」
 * 在排查时是两件事。失败类走 `warn`，其余走 `info`。
 */
/**
 * 平台日志口（`bootstrap` 装配时登记）。
 *
 * 2026-12-09 事故复盘：这一层原来是裸 `console.info`，而桌面端的 `logs/app.log` 只收平台日志口
 * 写出的行——于是「受众一条都没落库」时，日志里连一行都没有，只能靠猜。裸 console 只在没有
 * 日志口时兜底（终端里直接跑服务、用例里断言行）。
 */
type ScoringLogSink = (level: 'info' | 'warn', marker: string, fields: Readonly<Record<string, unknown>>) => void

let sink: ScoringLogSink | undefined

export function setNewsSentimentLogSink(next: ScoringLogSink | undefined): void {
  sink = next
}

export function logNewsSentimentScoring(fields: Readonly<Record<string, unknown>>): void {
  const payload = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
  const marker = String(fields.marker)
  const level = marker.endsWith('.failed') || marker.endsWith('.truncated') ? 'warn' : 'info'
  if (sink !== undefined) {
    sink(level, marker, payload)
    return
  }
  const line = JSON.stringify(payload)
  if (level === 'warn') console.warn(line)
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
  /**
   * 「升级给申猴」的计数（用户 2026-12-10：正文没抓到就直接升级，不在本地硬判）。
   * 与 `unscored` **分开记**：它既不是评完了，也不是评不了，是「该换有工具的那一层去取正文」。
   */
  escalated?: Readonly<Record<string, number>>
  /** 连续失败轮数与首次失败时刻：「静默 9 小时」那次就是没有这两个数。 */
  consecutiveUnavailableRounds?: number
  unavailableSince?: string
}>): void {
  logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring', ...input })
}
