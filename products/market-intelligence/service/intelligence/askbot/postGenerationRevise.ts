/**
 * 续单改稿的运行时（用户 2026-12-15 授权：「续单允许复用生成流程，普通生成那条路行为不变」）。
 *
 * 做什么：读者对已推那篇不满意 → 原话发回原群 @写手（`revise_post` 干的那一步）之后，
 * 在**同一个群**再盯一段：等写手改稿、等审稿结论 → 过 → 同一条记录追加一版 → 推一次「改版」。
 *
 * 三条边界：
 * ```
 * ① 不新建群、不新起一单：roomId 取自记录 detailRef；拿不到就交给兜底（另开单标「续改」）。
 * ② 不加假版本：只有真的读到新的审稿结论「发」才写第 N+1 版；超时/判不发都不写，如实回原因。
 * ③ 读者原话逐字进记录：payload.reader.feedback 原样存，不摘要、不改写。
 * ```
 */
export type PostReviseOutcome =
  | Readonly<{ ok: true; version: number; title: string; body: string; detail: string }>
  | Readonly<{ ok: false; reason: string; detail: string }>

export type PostReviseInput = Readonly<{
  workKey: string
  /** 这一单的群（取自记录 detailRef；没有就走兜底，不进这里）。 */
  roomId: string
  /** 读者这一轮的原话（逐字）。 */
  feedback: string
  /** 这一单现在的版本号（记录里最新一版的 revision）。 */
  version: number
  /** 上一版稿（兜底或对照用）。 */
  previousTitle: string
  previousBody: string
}>

export type PostReviseDeps = Readonly<{
  /** 读群里最近的真消息（只取结构与原文，不判内容）。 */
  readRoom: (roomId: string) => Promise<readonly Readonly<{ speaker: string; text: string; at: string }>[] | null>
  /** 把一版写进同一条记录（payload 由本模块给：读者原话 + 版本号 + 新稿）。 */
  appendVersion: (input: PostReviseInput & Readonly<{ title: string; body: string; review: string }>) => void
  /** 推送一次「改版 · 第 N 版」；没接线就不推（不假装推过）。 */
  pushRevision?: (input: Readonly<{ version: number; title: string; body: string }>) => Promise<void>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  timeoutMs?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

/** 审稿结论：只认「发」；「不过/打回/改」都算没结算（沿用生成线口径）。 */
export function reviseVerdictOf(text: string): 'pass' | 'reject' | 'unknown' {
  const line = text.split('\n').map((part) => part.trim()).find((part) => part.startsWith('结论')) ?? text.split('\n')[0] ?? ''
  if (/不发|不过|不继续|打回/.test(line)) return 'reject'
  if (/发/.test(line)) return 'pass'
  return 'unknown'
}

/** 从一条群消息里取标题（`【标题】…`）与正文（`【正文】…`）。 */
export function postOfGroupText(text: string): Readonly<{ title: string; body: string }> {
  const titleMatch = /【标题】([^\n]*)/u.exec(text)
  const bodyMatch = /【正文】([\s\S]*?)(?:【|$)/u.exec(text)
  return {
    title: titleMatch?.[1]?.trim() ?? '',
    body: (bodyMatch?.[1] ?? '').trim()
  }
}

/**
 * 盯这一段：等新的审稿结论「发」→ 写第 N+1 版并推一次。
 * 只读群、只写这一条记录；不碰普通生成那条路。
 */
export async function runPostRevise(input: PostReviseInput, deps: PostReviseDeps): Promise<PostReviseOutcome> {
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const pollMs = deps.pollMs ?? 2_000
  const timeoutMs = deps.timeoutMs ?? 30 * 60_000
  const started = now()
  let latestPost = { title: input.previousTitle, body: input.previousBody }
  let sawReject = ''
  for (;;) {
    if (now() - started >= timeoutMs) {
      const detail = sawReject !== ''
        ? `审稿判了不发：${sawReject.slice(0, 80)}`
        : `${String(Math.round(timeoutMs / 60_000))} 分钟没等到改稿与审稿结论`
      deps.log?.('post-revise-timeout', { workKey: input.workKey, detail })
      return { ok: false, reason: 'no-verdict', detail }
    }
    await sleep(pollMs)
    const rows = await deps.readRoom(input.roomId)
    if (rows === null) {
      deps.log?.('post-revise-room-unavailable', { workKey: input.workKey })
      continue
    }
    for (const row of rows) {
      const parsed = postOfGroupText(row.text)
      if (parsed.body !== '') latestPost = { title: parsed.title !== '' ? parsed.title : latestPost.title, body: parsed.body }
      const verdict = reviseVerdictOf(row.text)
      if (verdict === 'reject') sawReject = row.text
      if (verdict !== 'pass') continue
      // 审稿说「发」：此刻的稿就是最终版（最后一次收到的正文/标题）。
      if (latestPost.body === '') continue
      const version = input.version + 1
      // 注意：这里 `version` 是**新版本号**（覆盖 input 里「现有版本」那个值），落库以它为准。
      deps.appendVersion({ ...input, version, title: latestPost.title, body: latestPost.body, review: row.text })
      try {
        await deps.pushRevision?.({ version, title: latestPost.title, body: latestPost.body })
      } catch (error) {
        deps.log?.('post-revise-push-failed', { workKey: input.workKey, message: error instanceof Error ? error.message : String(error) })
      }
      deps.log?.('post-revise-version', { workKey: input.workKey, version })
      return {
        ok: true,
        version,
        title: latestPost.title,
        body: latestPost.body,
        detail: `第 ${String(version)} 版已写进同一条记录`
      }
    }
  }
}
