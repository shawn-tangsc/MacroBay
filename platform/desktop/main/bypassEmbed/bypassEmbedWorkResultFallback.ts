/**
 * 派活结果的**宿主兜底**（2026-12-10）：DSH 把结果归档进交办人 work 的 inbox，却没有唤醒交办人时，
 * 由宿主把那条结果按「当前」身份补投一次——只补投，不改 DSH 的任何数据。
 *
 * 为什么需要：`coordination-db.js` 在两种情况下会把结果**留档但不投递**——
 *  - 交办人的 parent work 已是终态（重置后恢复扫描把它判死）→ `delivery_status='archived'` + 不唤醒；
 *  - 未归档但唤醒门不满足（交办人不是 foreground、或有别的阻塞 wait）→ inbox 行永远 unread。
 * 两处都没有告警，交办人就以为「还在跑」，然后重派一单（#W13→#W14 就是这么来的）。
 *
 * 边界（Chief 2026-12-10 拍板）：
 *  - **只读**打开 `coordination.sqlite`（`mode=ro`），一行都不写；库内容不进日志；
 *  - 路径由调用方从旁路配置给，不硬编码；
 *  - 读不到/被锁/表不存在 → 跳过本轮，记一条 `host-fallback-skipped { reason }`，不影响别的功能；
 *  - 只对**频道发起**的会话生效——判据是「交办人就是频道那只 bot」，不是 `im_origin_json`（见下）；
 *  - 幂等键 `host-fallback:${workId}:${callId}`，同一单只注入一次；失败每轮退避重试，6 次后放弃并记账；
 *  - 开关默认 **on**（2026-12-10 真机 #W21 之后改的）；显式写 off/0/false/no 才关。
 */
export const WORK_RESULT_FALLBACK_SWITCH = 'workResultFallback'
export const WORK_RESULT_FALLBACK_STALE_MS = 30_000
/** 巡检节奏：30 秒（不是 5 秒）。补投晚 30 秒读者感知不到，但扫描次数从 1.7 万/天降到 2.8 千/天。 */
export const WORK_RESULT_FALLBACK_SCAN_MS = 30_000
export const WORK_RESULT_FALLBACK_MAX_ATTEMPTS = 6

export type WorkFallbackState = 'off' | 'on'

const DISABLED_VALUES: ReadonlySet<string> = new Set(['off', '0', 'false', 'no'])

/**
 * 开关**默认 on**（2026-12-10 真机 #W21：戌狗在房间里答完了，结果没回到交办人，手机上一片空白）。
 *
 * 只有显式写 off/0/false/no 才关；没写、写空串、写别的都按打开处理。理由：漏配必须落到
 * **能自证**的那一侧——打开有 `host-fallback-delivered { reason }` 一行说明补投了什么，
 * 关着只有一行 disabled、什么都证明不了。这个开关是为了「证明坏了能停手」，不是为了默认静默。
 */
export function isWorkResultFallbackEnabled(value: string | undefined): boolean {
  return !DISABLED_VALUES.has((value ?? '').trim().toLowerCase())
}

export type WorkFallbackCandidate = Readonly<{
  /** 交办人那件活（parent work）。 */
  workId: string
  callId: string
  callerBotId: string
  calleeBotId: string
  /** 父活的会话（可能是重置前的旧 id —— 注入时必须用当前会话，不用这个）。 */
  parentSessionId: string | null
  /** 要注入的正文：inbox 里的 renderedText 优先，退而用摘要。 */
  text: string
  reason: 'archived-live-parent' | 'unread-result'
}>

/** 只读连接的最小形状（生产是 node:sqlite，用例给夹具）。 */
export type FallbackDatabase = Readonly<{
  prepare: (sql: string) => { all: (...params: unknown[]) => unknown[] }
}>

const BASE_COLUMNS = `
  c.call_id as callId, c.parent_work_id as workId, c.caller_bot_id as callerBotId,
  c.callee_bot_id as calleeBotId, w.session_id as sessionId,
  (select i.payload_json from inbox i
     where i.work_id = c.parent_work_id and i.kind = 'result' and i.call_id = c.call_id
     order by i.seq desc limit 1) as payloadJson`

/**
 * 读两条检测条件（不猜、不扫正文）。只返回**频道发起**的会话。
 * A 归档但父活还活着；B 有超过 `staleMs` 仍未读、且没有正在投递的 result 行。
 */
export function readFallbackCandidates(
  database: FallbackDatabase,
  input: Readonly<{ now: number; staleMs?: number }>
): WorkFallbackCandidate[] {
  const staleMs = input.staleMs ?? WORK_RESULT_FALLBACK_STALE_MS
  const archived = database
    .prepare(`
      select ${BASE_COLUMNS}
      from calls c join works w on w.work_id = c.parent_work_id
      where c.delivery_status = 'archived'
        and w.status not in ('done', 'failed', 'stopped')`)
    .all() as RawRow[]
  const unread = database
    .prepare(`
      select ${BASE_COLUMNS}
      from inbox i join works w on w.work_id = i.work_id
        join calls c on c.call_id = i.call_id
      where i.kind = 'result' and i.read_at is null and i.created_at < ?
        and w.active_delivery_key is null and w.status in ('idle', 'waiting', 'queued')`)
    .all(input.now - staleMs) as RawRow[]

  return [
    ...archived.map((row) => toCandidate(row, 'archived-live-parent')),
    ...unread.map((row) => toCandidate(row, 'unread-result'))
  ]
}

type RawRow = {
  callId?: unknown
  workId?: unknown
  callerBotId?: unknown
  calleeBotId?: unknown
  sessionId?: unknown
  payloadJson?: unknown
}

function toCandidate(row: RawRow, reason: WorkFallbackCandidate['reason']): WorkFallbackCandidate {
  return {
    workId: String(row.workId ?? ''),
    callId: String(row.callId ?? ''),
    callerBotId: String(row.callerBotId ?? ''),
    calleeBotId: String(row.calleeBotId ?? ''),
    parentSessionId: typeof row.sessionId === 'string' ? row.sessionId : null,
    text: textOf(row.payloadJson),
    reason
  }
}

/** `payload_json.renderedText` 优先；退到 `body_preview`；都没有就给一句事实（不许编正文）。 */
function textOf(payloadJson: unknown): string {
  if (typeof payloadJson !== 'string' || payloadJson.trim() === '') return '（这条活的结果没有正文）'
  try {
    const parsed = JSON.parse(payloadJson) as { renderedText?: unknown; bodyPreview?: unknown }
    if (typeof parsed.renderedText === 'string' && parsed.renderedText.trim() !== '') return parsed.renderedText
    if (typeof parsed.bodyPreview === 'string' && parsed.bodyPreview.trim() !== '') return parsed.bodyPreview
  } catch {
    // 解析不了就不是我们能安全补投的正文：给一句事实，别把半截 JSON 当结果发出去。
  }
  return '（这条活的结果没有正文）'
}

export function fallbackIdempotencyKey(candidate: WorkFallbackCandidate): string {
  return `host-fallback:${candidate.workId}:${candidate.callId}`
}

export type FallbackInjection = Readonly<{
  /** 注入目标：交办人**当前**的 bot id（按名字现解析，不用旧 return_address）。 */
  toBotId: string
  /** 实际写进去的会话 id（bot id = 会话 id 时与 toBotId 相同；分开记是为了核对）。 */
  sessionId: string
  send: (text: string, requestId: string) => Promise<{ ok: true } | { ok: false; code: string }>
}>

export function createWorkResultFallback(input: {
  enabled: boolean
  /** 只读打开检测库；读不到返回 null（记 skipped，不影响本轮其他功能）。 */
  openDatabase: () => FallbackDatabase | null
  /**
   * 关掉本轮那个只读连接。**每轮都要关**：这是别人正在写的 WAL 库，
   * 每 30 秒留一个句柄不关，一夜就是几千个连接压在它身上（存储线 2026-12-10）。
   */
  closeDatabase?: (database: FallbackDatabase) => void
  /**
   * 只对我们管的那个目标（戌狗）相关、**且交办人是频道那只 bot** 的单子补投。
   * 后者就是「频道发起」的判据：只有频道那只 bot 的会话会承载手机请求。
   */
  isTarget: (candidate: WorkFallbackCandidate) => boolean
  /** 每次扫的时候现算注入端口（交办人的当前 id + 发送函数）。 */
  resolveInjection: (candidate: WorkFallbackCandidate) => Promise<FallbackInjection | null> | FallbackInjection | null
  /**
   * 注入过没有（跨进程也要记得：调用方把账本落盘）。
   * `readable === false`（文件在、但解析失败）时**一条都不注入**——否则「读不到」会被当成
   * 「第一次跑」，把每一条都重投一遍（存储线 2026-12-10 指出的那个病）。
   */
  ledger: Readonly<{ has: (key: string) => boolean; add: (key: string) => void; readable?: boolean }>
  log: (event: string, fields: Record<string, unknown>) => void
  now?: () => number
  /** 每个候选的失败计数（同一单最多试 6 次）。 */
  attempts?: Map<string, number>
}): { scanOnce: () => Promise<{ injected: number; failed: number; skipped: number }> } {
  const now = input.now ?? (() => Date.now())
  const attempts = input.attempts ?? new Map<string, number>()

  return {
    async scanOnce() {
      if (!input.enabled) return { injected: 0, failed: 0, skipped: 0 }
      if (input.ledger.readable === false) {
        input.log('host-fallback-ledger-unreadable', { reason: 'ledger-parse-failed' })
        return { injected: 0, failed: 0, skipped: 0 }
      }
      let database: FallbackDatabase | null
      try {
        database = input.openDatabase()
      } catch (error) {
        input.log('host-fallback-skipped', { reason: error instanceof Error ? error.message : String(error) })
        return { injected: 0, failed: 0, skipped: 0 }
      }
      if (database === null) {
        input.log('host-fallback-skipped', { reason: 'coordination-db-unavailable' })
        return { injected: 0, failed: 0, skipped: 0 }
      }
      let candidates: WorkFallbackCandidate[]
      try {
        candidates = readFallbackCandidates(database, { now: now() })
      } catch (error) {
        // 表不存在 / 库被锁 / schema 变了：跳过本期兜底，其余功能不受影响。
        input.log('host-fallback-skipped', { reason: error instanceof Error ? error.message : String(error) })
        return { injected: 0, failed: 0, skipped: 0 }
      } finally {
        // 读失败也要关：连接是我们开的。
        try {
          input.closeDatabase?.(database)
        } catch {
          // 关不掉只影响这一个句柄，不影响本轮结论。
        }
      }

      let injected = 0
      let failed = 0
      let skipped = 0
      for (const candidate of candidates) {
        const key = fallbackIdempotencyKey(candidate)
        if (input.ledger.has(key)) {
          skipped += 1
          continue
        }
        if (!input.isTarget(candidate)) {
          skipped += 1
          continue
        }
        const tried = attempts.get(key) ?? 0
        if (tried >= WORK_RESULT_FALLBACK_MAX_ATTEMPTS) {
          input.log('host-fallback-given-up', {
            workId: candidate.workId, callId: candidate.callId, attempts: tried, reason: candidate.reason
          })
          skipped += 1
          continue
        }
        let injection: FallbackInjection | null
        try {
          injection = await input.resolveInjection(candidate)
        } catch (error) {
          injection = null
          input.log('host-fallback-skipped', {
            workId: candidate.workId, callId: candidate.callId, reason: error instanceof Error ? error.message : String(error)
          })
        }
        if (injection === null) {
          skipped += 1
          continue
        }
        attempts.set(key, tried + 1)
        const outcome = await injection.send(candidate.text, key).catch((error: unknown) => ({
          ok: false as const,
          code: error instanceof Error ? error.message : String(error)
        }))
        if (outcome.ok) {
          input.ledger.add(key)
          attempts.delete(key)
          injected += 1
          input.log('host-fallback-delivered', {
            workId: candidate.workId,
            callId: candidate.callId,
            toBotId: injection.toBotId,
            sessionId: injection.sessionId,
            resultLength: candidate.text.length,
            reason: candidate.reason,
            attempt: tried + 1
          })
        } else {
          failed += 1
          input.log('host-fallback-failed', {
            workId: candidate.workId,
            callId: candidate.callId,
            toBotId: injection.toBotId,
            attempt: tried + 1,
            code: outcome.code
          })
        }
      }
      return { injected, failed, skipped }
    }
  }
}
