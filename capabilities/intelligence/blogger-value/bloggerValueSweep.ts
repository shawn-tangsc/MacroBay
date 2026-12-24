import type { RawIntelligenceRecord } from '@capabilities/data-sources'

import { bloggerValueQuestion } from '../analysis/bloggerValueQuestion'
import {
  bloggerPostKeyOf,
  bloggerValueGatePolicy,
  normalizeBloggerPostText,
  parseBloggerValueVerdict,
  type BloggerValueAttemptError
} from '../contracts/bloggerValueVerdict'
import type { MonkeyPostValueRecord } from '../store/monkeyPostValueStore'
import { bloggerRawPostOf, type BloggerRawPost } from '../x-bloggers/bloggerRawPost'
import { pruneBloggerValueBackups } from './bloggerValueBackup'
import { cleanupBloggerValueDrop } from './bloggerValueCleanup'
import {
  EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY,
  type BloggerValueSweepDeps,
  type BloggerValueSweepSummary
} from './bloggerValueTypes'

/**
 * 博主帖「信息价值」闸门的一轮（r55 §十二 / 技术设计 §3.2、§3.4、§4.4）。
 *
 * 顺序：① 先续跑 pending drop 清理（不再调模型）；② 对没有判定/正文已变的 x-bloggers raw 逐帖问
 * 墨尾一次（每轮 ≤30 帖、连续 3 次失败停轮；失败退避 5m/15m、3 次后保持未判）；③ 判出 drop 立即
 * 备份并清理；④ 对保留期内 done drop 幂等复扫；⑤ 清理过期判定/审计/备份。
 *
 * 不重跑新闻/热点，不改 UI；读不到正文的帖按未判（不展示、不删）。
 */

type RawPostEntry = Readonly<{ record: RawIntelligenceRecord; post: BloggerRawPost }>

function recordAttempt(
  deps: BloggerValueSweepDeps,
  postKey: string,
  contentSig: string,
  attempts: number,
  lastError: BloggerValueAttemptError,
  nowMs: number,
  nowIso: string
): void {
  const backoff = bloggerValueGatePolicy.retryBackoffMs
  const delay = backoff[Math.min(Math.max(attempts, 1) - 1, backoff.length - 1)] ?? 0
  deps.valueStore.recordAttempt({
    postKey,
    contentSig,
    attempts,
    lastError,
    nextAttemptAt: new Date(nowMs + delay).toISOString(),
    now: nowIso
  })
}

function selectRawPosts(deps: BloggerValueSweepDeps): RawPostEntry[] {
  const entries: RawPostEntry[] = []
  for (const record of deps.listRawRecords()) {
    const post = bloggerRawPostOf(record, deps.readPayloadBody)
    if (post === undefined) continue
    entries.push({ record, post })
  }
  return entries.sort((left, right) => {
    const rightMs = Date.parse(right.record.detectedAt)
    const leftMs = Date.parse(left.record.detectedAt)
    if (Number.isFinite(rightMs) && Number.isFinite(leftMs) && rightMs !== leftMs) return rightMs - leftMs
    return right.record.rawRecordId.localeCompare(left.record.rawRecordId)
  })
}

export async function runBloggerValueSweep(deps: BloggerValueSweepDeps): Promise<BloggerValueSweepSummary> {
  const log = deps.log
  const nowIso = deps.now()
  const nowMs = Date.parse(nowIso)
  if (!Number.isFinite(nowMs)) {
    log?.('warn', 'Blogger value sweep skipped', {
      marker: 'mi.blogger-value', state: 'failed', reason: 'invalid-now'
    })
    return EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY
  }
  let judged = 0
  let keep = 0
  let drop = 0
  let cleaned = 0
  let pending = 0
  let failed = 0
  let exhausted = 0
  let rescanned = 0
  let rescanRemoved = 0

  // ① 先续跑 pending drop 清理（不再调模型）。
  try {
    for (const verdict of deps.valueStore.listPendingDropCleanups()) {
      const result = await cleanupBloggerValueDrop(deps, verdict, { batchId: deps.batchId })
      if (result.state === 'done') cleaned += 1
      else pending += 1
    }
  } catch (error) {
    log?.('warn', 'Blogger value pending cleanup scan failed', {
      marker: 'mi.blogger-value', state: 'failed', reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
  }

  // ② 判未判/正文变化的帖（每帖每轮最多一次墨尾调用）。
  try {
    const entries = selectRawPosts(deps)
    const verdicts = new Map<string, MonkeyPostValueRecord>()
    for (const record of deps.valueStore.listVerdicts()) verdicts.set(record.postKey, record)
    let calls = 0
    let consecutiveFailures = 0
    for (const { record, post } of entries) {
      if (calls >= bloggerValueGatePolicy.maxPostsPerRun) break
      if (post.textState !== 'available' || post.text.trim().length === 0) continue
      const postKey = bloggerPostKeyOf(post.id)
      const contentSig = post.contentSig
      const existing = verdicts.get(postKey)
      if (existing !== undefined && existing.contentSig === contentSig) continue
      const attempt = deps.valueStore.getAttempt(postKey)
      const sameAttempt = attempt !== undefined && attempt.contentSig === contentSig ? attempt : undefined
      if (sameAttempt !== undefined) {
        if (sameAttempt.attempts >= bloggerValueGatePolicy.maxAttempts) {
          exhausted += 1
          continue
        }
        if (Date.parse(sameAttempt.nextAttemptAt) > nowMs) continue
      }

      let result: Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>
      try {
        result = await deps.runTask('value', () => deps.ask([{
          role: 'user',
          content: bloggerValueQuestion({
            handle: post.handle,
            postedAt: post.postedAt,
            url: post.url,
            text: post.text
          })
        }]))
      } catch {
        result = { ok: false, code: 'task-failed' }
      }
      calls += 1
      if (!result.ok) {
        const attempts = (sameAttempt?.attempts ?? 0) + 1
        recordAttempt(deps, postKey, contentSig, attempts, 'ask-failed', nowMs, nowIso)
        failed += 1
        consecutiveFailures += 1
        log?.('warn', 'Blogger value judge failed', {
          marker: 'mi.blogger-value', postKey, state: attempts >= bloggerValueGatePolicy.maxAttempts ? 'exhausted' : 'failed',
          reason: 'ask-failed', code: result.code, attempts
        })
        if (consecutiveFailures >= bloggerValueGatePolicy.consecutiveFailureStop) break
        continue
      }
      const verdict = parseBloggerValueVerdict(result.text)
      if (verdict === undefined) {
        const attempts = (sameAttempt?.attempts ?? 0) + 1
        recordAttempt(deps, postKey, contentSig, attempts, 'unparseable', nowMs, nowIso)
        failed += 1
        consecutiveFailures += 1
        log?.('warn', 'Blogger value judge failed', {
          marker: 'mi.blogger-value', postKey, state: attempts >= bloggerValueGatePolicy.maxAttempts ? 'exhausted' : 'failed',
          reason: 'unparseable', attempts
        })
        if (consecutiveFailures >= bloggerValueGatePolicy.consecutiveFailureStop) break
        continue
      }
      consecutiveFailures = 0
      let recorded: MonkeyPostValueRecord
      try {
        recorded = deps.valueStore.recordVerdict({
          postKey,
          postId: post.id,
          verdict,
          contentSig,
          judgedAt: nowIso,
          rawRecordId: record.rawRecordId,
          cleanupState: verdict === 'drop' ? 'pending' : 'none',
          now: nowIso
        })
        deps.valueStore.clearAttempt(postKey)
        deps.valueStore.appendAudit({
          at: nowIso,
          postKey,
          action: existing === undefined ? 'verdict-recorded' : 'verdict-replaced',
          detail: {
            postId: post.id,
            handle: post.handle,
            url: post.url,
            verdict,
            contentSig,
            summary: normalizeBloggerPostText(post.text).slice(0, 80),
            executor: 'intelligence.blogger-value-gate'
          },
          batchId: deps.batchId
        })
      } catch (error) {
        const attempts = (sameAttempt?.attempts ?? 0) + 1
        try {
          recordAttempt(deps, postKey, contentSig, attempts, 'ask-failed', nowMs, nowIso)
        } catch {
          /* 尝试记录也写不进去：下轮还会再问；不删、不放行。 */
        }
        failed += 1
        consecutiveFailures += 1
        log?.('warn', 'Blogger value verdict write failed', {
          marker: 'mi.blogger-value', postKey, state: 'failed', reason: 'verdict-write-failed', attempts,
          error: error instanceof Error ? error.message.slice(0, 120) : 'Error'
        })
        if (consecutiveFailures >= bloggerValueGatePolicy.consecutiveFailureStop) break
        continue
      }
      judged += 1
      if (verdict === 'keep') {
        keep += 1
        verdicts.set(postKey, recorded)
      } else {
        drop += 1
        const cleanup = await cleanupBloggerValueDrop(deps, recorded, { batchId: deps.batchId })
        if (cleanup.state === 'done') {
          cleaned += 1
          verdicts.set(postKey, { ...recorded, cleanupState: 'done' })
        } else {
          pending += 1
          verdicts.set(postKey, recorded)
        }
      }
      log?.('info', 'Blogger value judged', {
        marker: 'mi.blogger-value', postKey, state: verdict, handle: post.handle
      })
    }
  } catch (error) {
    log?.('warn', 'Blogger value judging failed', {
      marker: 'mi.blogger-value', state: 'failed', reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
  }

  // ③ 保留期内 done drop 幂等复扫（兜住在飞归一化晚写出的派生）。
  try {
    const since = new Date(nowMs - bloggerValueGatePolicy.rescanWindowMs).toISOString()
    for (const verdict of deps.valueStore.listDropVerdictsSince(since)) {
      if (verdict.cleanupState !== 'done') continue
      rescanned += 1
      const result = await cleanupBloggerValueDrop(deps, verdict, { batchId: deps.batchId, rescan: true })
      if (result.state === 'done' && result.removed) rescanRemoved += 1
    }
  } catch (error) {
    log?.('warn', 'Blogger value rescan failed', {
      marker: 'mi.blogger-value', state: 'failed', reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
  }

  // ④ 保留期清理：备份 7 天；判定/尝试/审计 30 天（pending drop 不清理）。
  let backups = 0
  try {
    backups = pruneBloggerValueBackups(deps.dataDir, nowMs - bloggerValueGatePolicy.backupRetentionMs)
  } catch {
    backups = 0
  }
  let pruned = { verdicts: 0, attempts: 0, audits: 0 }
  try {
    pruned = deps.valueStore.pruneOlderThan(new Date(nowMs - bloggerValueGatePolicy.judgementRetentionMs).toISOString())
  } catch (error) {
    log?.('warn', 'Blogger value prune failed', {
      marker: 'mi.blogger-value', state: 'failed', reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
  }
  if (backups + pruned.verdicts + pruned.attempts + pruned.audits > 0) {
    try {
      deps.valueStore.appendAudit({
        at: nowIso,
        postKey: '*',
        action: 'pruned',
        detail: { backups, ...pruned },
        batchId: deps.batchId
      })
    } catch {
      /* 审计写失败不改写清理事实。 */
    }
  }
  return {
    judged,
    keep,
    drop,
    cleaned,
    pending,
    failed,
    exhausted,
    rescanned,
    rescanRemoved,
    pruned: { backups, ...pruned }
  }
}
