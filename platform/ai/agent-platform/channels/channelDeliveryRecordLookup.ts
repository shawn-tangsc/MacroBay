/**
 * Owner: platform/ai/agent-platform/channels。
 *
 * **投递记录的只读反查**（2026-12-10）：读者/模型手上只有「我刚问的那句话」或「刚派出去的那一单」，
 * 要能问出「它到底投了没有、到哪一步了」。
 *
 * 只用既有那张 `channel_delivery_attempts`（四态与重试都记在里面），**不新造表、不返回正文**：
 *  - 只读：一条 `select`，没有任何写；
 *  - 两种查法：不给 `sourceId` 就是「最近几条」（latest），给了就按那一单的身份反查（byJudgement）；
 *  - 正文不出来：读者能看到的是正文，这里只交状态；正文要看去通道里看。
 *
 * 为什么单独成文件：`ChannelDeliveryRepository` 是投递状态机的写侧（378 行），只读查询放这里，
 * 两边都不为对方长个子。
 */
type PreparedDatabase = {
  connection: {
    prepare: (sql: string) => {
      all: (...params: Array<string | number>) => unknown[]
    }
  }
}

export type ChannelDeliveryRecord = Readonly<{
  status: string
  attemptCount: number
  sendRevision: number
  sourceType: string
  sourceId: string | null
  completedAt: string | null
  /** 跳过的原因（`status='skipped'` 时来自稳定错误码，例如 `delivery-empty-output`）。 */
  skipReason?: string
  /** 失败的原因码（`status='failed'` 时）。 */
  errorCode?: string
}>

type Row = {
  status: string
  attempt_count: number
  send_revision: number
  source_type: string
  source_id: string | null
  completed_at: string | null
  stable_error_code: string | null
}

export const CHANNEL_DELIVERY_RECORD_LIMIT = Object.freeze({ default: 20, max: 50 })

export function findChannelDeliveryRecords(
  database: PreparedDatabase,
  input: { channelId?: string; sourceId?: string; limit?: number }
): ChannelDeliveryRecord[] {
  const limit = clampLimit(input.limit)
  const where: string[] = []
  const params: Array<string | number> = []
  if (input.channelId !== undefined && input.channelId !== '') {
    where.push('channel_id = ?')
    params.push(input.channelId)
  }
  if (input.sourceId !== undefined && input.sourceId !== '') {
    where.push('source_id = ?')
    params.push(input.sourceId)
  }
  const sql = `select status, attempt_count, send_revision, source_type, source_id, completed_at, stable_error_code
    from channel_delivery_attempts
    ${where.length === 0 ? '' : `where ${where.join(' and ')}`}
    order by created_at desc
    limit ?`
  const rows = database.connection.prepare(sql).all(...params, limit) as Row[]
  return rows.map((row) => ({
    status: row.status,
    attemptCount: row.attempt_count,
    sendRevision: row.send_revision,
    sourceType: row.source_type,
    sourceId: row.source_id,
    completedAt: row.completed_at,
    ...(row.status === 'skipped' && row.stable_error_code !== null ? { skipReason: row.stable_error_code } : {}),
    ...(row.status === 'failed' && row.stable_error_code !== null ? { errorCode: row.stable_error_code } : {})
  }))
}

/** 上限只降不升：一次反查最多 50 行，不让它变成整表扫描。 */
function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return CHANNEL_DELIVERY_RECORD_LIMIT.default
  const whole = Math.floor(limit)
  if (whole < 1) return 1
  return Math.min(whole, CHANNEL_DELIVERY_RECORD_LIMIT.max)
}
