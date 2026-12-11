/**
 * 成稿类派活的去重闸（用户 2026-12-11）：读者对**同一条引用**说同一件事两次，
 * 现在是两次派活 → 两版稿。平台在派之前算键，命中就不派、回固定话术。
 *
 * 键 = hash(素材 text + title) + hash(读者要求那一句)——只比相同/不同，不看内容质量。
 * 窗口：受理后 ASK_BOT_POST_DEDUPE_WINDOW_MS 内不再派（在飞、已完成都算）。
 * 只对 workflow=post 生效；素材为空时更早的 material-missing 已拦下，不走这里。
 */
import { createHash } from 'node:crypto'

export const ASK_BOT_POST_DEDUPE_WINDOW_MS = 10 * 60 * 1000

type Entry = { at: number; inFlight: boolean }
const entries = new Map<string, Entry>()

export function postDedupeKey(input: Readonly<{ text: string; title?: string; question: string }>): string {
  const hash = createHash('sha256')
  hash.update(input.text.trim())
  hash.update('\u0000')
  hash.update((input.title ?? '').trim())
  hash.update('\u0000')
  hash.update(input.question.trim())
  return hash.digest('hex').slice(0, 24)
}

export type PostDispatchGate =
  | Readonly<{ ok: true; keyHash: string; release: () => void }>
  | Readonly<{ ok: false; keyHash: string; reason: 'in-flight' | 'recent-done' }>

/**
 * 派之前过闸：返回 ok 则登记在飞；`release()` 在这一单真正结束时调用（workflow 的 promise 落定）。
 * 命中窗口内已有记录 → ok:false + 原因。时钟由调用方注入，便于用例。
 */
export function beginPostDispatch(input: Readonly<{
  text: string
  title?: string
  question: string
  now: number
  windowMs?: number
}>): PostDispatchGate {
  const keyHash = postDedupeKey(input)
  const windowMs = input.windowMs ?? ASK_BOT_POST_DEDUPE_WINDOW_MS
  const existing = entries.get(keyHash)
  if (existing !== undefined) {
    if (existing.inFlight) return { ok: false, keyHash, reason: 'in-flight' }
    if (input.now - existing.at < windowMs) return { ok: false, keyHash, reason: 'recent-done' }
  }
  entries.set(keyHash, { at: input.now, inFlight: true })
  return {
    ok: true,
    keyHash,
    release: () => {
      const current = entries.get(keyHash)
      if (current === undefined) return
      entries.set(keyHash, { at: input.now, inFlight: false })
    }
  }
}

/** 用例之间清账（生产不调用）。 */
export function resetPostDispatchDedupeForTest(): void {
  entries.clear()
}
