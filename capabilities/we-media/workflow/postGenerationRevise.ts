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
import { REVIEW_PUBLISH_WORDS, reviewWordOf } from '../contracts/postGenerationItems'
import { postgenRuleEmbedTextByNameOf } from './postgenStepRules'
import type { PostgenFlow } from './postgenFlow'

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
  /** 写手与审稿人的完整显示名（平台叫醒审稿时用，不靠写手自己想起来）。 */
  writerName?: string
  reviewerName?: string
  /** 这一单的流程版本（终审规则按 flow/步名查，不指死旧索引 7）。 */
  flow?: PostgenFlow
}>

export type PostReviseDeps = Readonly<{
  /** 读群里最近的真消息（只取结构与原文，不判内容）。 */
  readRoom: (roomId: string) => Promise<readonly Readonly<{ speaker: string; text: string; at: string }>[] | null>
  /** 把一版写进同一条记录（payload 由本模块给：读者原话 + 版本号 + 新稿）。 */
  appendVersion: (input: PostReviseInput & Readonly<{ title: string; body: string; review: string }>) => void
  /** 推送一次「改版 · 第 N 版」；没接线就不推（不假装推过）。 */
  pushRevision?: (input: Readonly<{ version: number; title: string; body: string }>) => Promise<void>
  /**
   * **交给祖师爷**（2026-12-15 拍 C）：审过写第 N+1 版后，平台只叫醒它、把改后全文交给它，
   * 由它调 publish_revision 发回频道；平台自己不往频道推。
   */
  handoffRevision?: (input: Readonly<{ version: number; title: string; body: string }>) => Promise<void>
  /**
   * 平台**主动叫醒审稿**（2026-12-15 真机：写手改完只贴在群里、没 @ 审稿，读者那边什么都收不到）。
   * 每出现一版新稿叫一次，不重复刷屏。
   */
  wakeReviewer?: (input: Readonly<{ text: string }>) => Promise<void>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  timeoutMs?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

/**
 * 终审结论（旧三审口径的历史原文如「【审正文】结论：过。」仍兼容）。
 * 词表只有一处：`contracts/postGenerationItems` 的 `reviewWordOf`（过／通过／发…＝pass，
 * 不过／打回／改／重写／不发／不继续／拒＝reject）；认【终审】与旧【审正文】【审标题】前缀与多行。
 */
export function reviseVerdictOf(text: string): 'pass' | 'reject' | 'unknown' {
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^\s*【(?:终审|审(?:正文|标题|稿|卡))】\s*/u, '').trim()
    const matched = /^(?:整单结论|结论)\s*[：:]\s*(.*)$/u.exec(line)
    if (matched === null) continue
    // 结论句尾的句号不是结论的一部分（「结论：过。」＝过）；词表仍只认那 14 个原词。
    const word = reviewWordOf((matched[1] ?? '').replace(/[。．.!！;；]+$/u, '').trim())
    if (word === undefined) continue
    return REVIEW_PUBLISH_WORDS.includes(word) ? 'pass' : 'reject'
  }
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
  /** 已经叫过审稿的稿子（按正文原文去重，同一版只叫一次）。 */
  const woken = new Set<string>([input.previousBody])
  const MIN_REVISED_DRAFT = 120
  /** 这一条像不像「写手交回的改稿」：带【正文】标记，或是写手本人发的一整段长文（没标记也要能叫醒审）。 */
  const looksLikeDraftOf = (row: Readonly<{ speaker: string; text: string }>, parsedBody: string): boolean => {
    if (parsedBody !== '') return true
    if (input.writerName !== undefined && row.speaker.trim() === input.writerName.trim()) return row.text.trim().length >= MIN_REVISED_DRAFT
    return false
  }
  const wakeOnce = async (draftBody: string): Promise<void> => {
    if (deps.wakeReviewer === undefined || draftBody === '' || woken.has(draftBody)) return
    woken.add(draftBody)
    const reviewer = (input.reviewerName ?? '').trim()
    const ask = reviewer === '' ? '请审稿人' : `@${reviewer}`
    try {
      await deps.wakeReviewer({
        text: `${ask} 写手已交改稿（见上一条【正文】与【标题】）。请按下面随本条给出的终审规则全文终审，只审对错；不要 read 规则文件、不要 find/ls/grep 找规则。结论写「结论：过」或「结论：不过」（写明改正文第 N 处或改标题；不过只交审稿结论，平台会退回改稿）；过了平台把第 N 版推回频道。\n${postgenRuleEmbedTextByNameOf('终审', input.flow ?? 'legacy-8')}`
      })
    } catch (error) {
      deps.log?.('post-revise-wake-failed', { workKey: input.workKey, message: error instanceof Error ? error.message : String(error) })
    }
  }
  /** 轮询次数：读不到东西时也要能说清「一直在读、读到几行」，别让失败无声（2026-12-15 真机）。 */
  let polls = 0
  for (;;) {
    if (now() - started >= timeoutMs) {
      const detail = sawReject !== ''
        ? `审稿判了不发：${sawReject.slice(0, 80)}`
        : `${String(Math.round(timeoutMs / 60_000))} 分钟没等到改稿与审稿结论`
      deps.log?.('post-revise-timeout', { workKey: input.workKey, detail })
      return { ok: false, reason: 'no-verdict', detail }
    }
    await sleep(pollMs)
    polls += 1
    const rows = await deps.readRoom(input.roomId)
    if (rows === null) {
      deps.log?.('post-revise-room-unavailable', { workKey: input.workKey, polls })
      continue
    }
    // 读到了但第一轮就是空的：记一条（真机 06:01 那次「读完没结果」就是死在这里看不出来）。
    if (rows.length === 0 && polls % 30 === 1) {
      deps.log?.('post-revise-waiting', { workKey: input.workKey, polls, rows: 0 })
    }
    for (const row of rows) {
      const parsed = postOfGroupText(row.text)
      if (parsed.body !== '') latestPost = { title: parsed.title !== '' ? parsed.title : latestPost.title, body: parsed.body }
      // 新的一版稿（带标记或写手本人发的长文）：平台主动叫审稿，别等写手自己想起来 @。
      if (looksLikeDraftOf(row, parsed.body)) await wakeOnce(parsed.body !== '' ? parsed.body : row.text.trim())
      const verdict = reviseVerdictOf(row.text)
      // 看到结论就留一行（谁、判成什么、开头 20 字）——判不出时能直接看出是哪一句、为什么。
      if (verdict !== 'unknown') {
        deps.log?.('post-revise-review-row', { workKey: input.workKey, verdict, head: row.text.trim().slice(0, 20) })
      }
      if (verdict === 'reject') sawReject = row.text
      if (verdict !== 'pass') continue
      // 审稿说「发」：此刻的稿就是最终版（最后一次收到的正文/标题）。
      if (latestPost.body === '') continue
      const version = input.version + 1
      // 注意：这里 `version` 是**新版本号**（覆盖 input 里「现有版本」那个值），落库以它为准。
      deps.appendVersion({ ...input, version, title: latestPost.title, body: latestPost.body, review: row.text })
      try {
        // 先叫醒祖师爷（C 路径）；没有这个出口才回落到旧的直接推送（过渡期不两路发）。
        if (deps.handoffRevision !== undefined) await deps.handoffRevision({ version, title: latestPost.title, body: latestPost.body })
        else await deps.pushRevision?.({ version, title: latestPost.title, body: latestPost.body })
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
