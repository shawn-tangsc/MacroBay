/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * Bot 生命周期的两个动作：`duplicate-bot` / `delete-bot`（都是 ds-bot 现有端点，纯本地接线）。
 *
 * ## 用途
 *
 * 「模板 + 每期实例」：留一只模板 bot 不动，每期复制出一只实例跑任务。
 *
 * ## 删的时机（用户 2026-12-06 改的口径）
 *
 * **不在本期跑完就删，留到下一期开始前再删。** 因为推送带作者、读者回复会按
 * `(channelId, message_id)` 反查落回写它的那只 bot（平台 `findPushSourceAgent`）——
 * 一跑完就删，读者在两期之间回复那条推送就会落进一只已经不存在的 bot。
 *
 * 所以 `rotateInstance` 的顺序是：**先删上一期 → 失败就停 → 再复制本期 → 改名**。
 * 常态名册最多「模板 + 上一期 + 本期」= 3 只。
 *
 * ## 两条实现事实（源码）
 *
 * - `duplicate-bot` 落到 `roster.duplicateBot(id)`（channel.js:741-743）：复制 instructions / role /
 *   avatar / workDir / extraDirs，**新 bot、新会话、新记忆**，名字带 " copy"（可再 update-bot 改名）。
 * - `delete-bot` 落到 `roster.deleteBot(id)`（channel.js:901-903）：会话走
 *   `workspaceRegistry.archiveSession`（**归档，不是删原文**）、记忆 rename 到 `<记忆根>/archive/<名>`。
 *   Main Bot 不许删。
 */

export type DshPost = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

export type BotLifecycleFailure =
  | { kind: 'auth-rejected'; detail: string }
  | { kind: 'route-unreachable'; detail: string }
  | { kind: 'refused'; detail: string }
  | { kind: 'no-id'; detail: string }

export type DuplicateResult = { ok: true; botId: string } | { ok: false; failure: BotLifecycleFailure }
export type DeleteResult = { ok: true } | { ok: false; failure: BotLifecycleFailure }

type Envelope = { ok?: unknown; value?: unknown; error?: { message?: unknown } }

async function call(post: DshPost, endpoint: string, payload: Record<string, unknown>): Promise<
  { ok: true; value: unknown } | { ok: false; failure: BotLifecycleFailure }
> {
  const response = await post(endpoint, payload)
  if (response === null) return { ok: false, failure: { kind: 'route-unreachable', detail: `${endpoint}: no response` } }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, failure: { kind: 'auth-rejected', detail: `${endpoint} ${response.status}` } }
  }
  if (response.status !== 200) {
    return { ok: false, failure: { kind: 'route-unreachable', detail: `${endpoint} ${response.status}` } }
  }
  const body = (await response.json().catch(() => ({}))) as Envelope
  if (body.ok !== true) {
    const message = typeof body.error?.message === 'string' ? body.error.message : `${endpoint} refused`
    return { ok: false, failure: { kind: 'refused', detail: message } }
  }
  return { ok: true, value: body.value }
}

export async function duplicateBot(post: DshPost, sourceBotId: string): Promise<DuplicateResult> {
  const result = await call(post, 'duplicate-bot', { id: sourceBotId })
  if (!result.ok) return result
  const value = result.value as { id?: unknown; bot?: { id?: unknown } } | null
  const botId = typeof value?.id === 'string' ? value.id : typeof value?.bot?.id === 'string' ? value.bot.id : ''
  if (botId === '') return { ok: false, failure: { kind: 'no-id', detail: 'duplicate-bot returned no id' } }
  return { ok: true, botId }
}

export async function deleteBot(post: DshPost, botId: string): Promise<DeleteResult> {
  const result = await call(post, 'delete-bot', { id: botId })
  return result.ok ? { ok: true } : result
}

export async function renameBot(post: DshPost, botId: string, name: string): Promise<DeleteResult> {
  const result = await call(post, 'update-bot', { id: botId, name })
  return result.ok ? { ok: true } : result
}

/**
 * 一轮实例化：**先删上一期（失败即停），再复制本期并改名**。
 *
 * 返回 `staleInstance` 让调用方知道「上一期没删掉」——此时**不许开始本期**（不许堆积），
 * 也不许把失败折成「本期没跑」：这是一条要人看的运维状态。
 */
export async function rotateInstance(input: {
  post: DshPost
  templateBotId: string
  previousInstanceId?: string
  name: string
}): Promise<
  | { ok: true; botId: string; deletedPrevious: boolean }
  | { ok: false; stage: 'delete-previous' | 'duplicate' | 'rename'; failure: BotLifecycleFailure; staleInstance: boolean }
> {
  let deletedPrevious = false
  if (input.previousInstanceId !== undefined) {
    const deleted = await deleteBot(input.post, input.previousInstanceId)
    if (!deleted.ok) {
      // 上一期没删掉：停在这里，不建下一期（否则名册会堆）。
      return { ok: false, stage: 'delete-previous', failure: deleted.failure, staleInstance: true }
    }
    deletedPrevious = true
  }
  const duplicated = await duplicateBot(input.post, input.templateBotId)
  if (!duplicated.ok) return { ok: false, stage: 'duplicate', failure: duplicated.failure, staleInstance: false }
  const renamed = await renameBot(input.post, duplicated.botId, input.name)
  if (!renamed.ok) {
    // 复制成功但改名失败：实例已经存在，别悄悄删它（删了会丢它刚建的会话），交给调用方处理。
    return { ok: false, stage: 'rename', failure: renamed.failure, staleInstance: false }
  }
  return { ok: true, botId: duplicated.botId, deletedPrevious }
}
