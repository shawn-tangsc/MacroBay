/**
 * 续单改版「叫醒祖师爷」这一棒（Chief 2026-12-15 05:16 真机后定）。
 *
 * 背景：04:47 那单审过第 40 版改稿（旧三审原文「【审正文】 结论：过 理由：…」），但频道什么都没收到。
 * 除了判决认不出，还有一条：**叫醒那一下失败过一次**（`post-revise-wake-post-failed`，
 * 宿主回 `bot/unavailable`），旧实现一次失败就哑掉——改版无声消失。
 *
 * 这里只做三件事，都围着「不能让改版无声消失」：
 * ```
 * ① 唤醒文本只有一份（平台唤醒祖师爷时说什么：单号、第几版、改后全文、要它调哪个工具）；
 * ② 叫醒失败留**具名状态** `payload.revise.wake='pending'`（记录里，不是内存），并在日志里说清；
 * ③ 下一个能触发的时机（应用启动）把 pending 的再叫一次；成功写回 `sent`。
 * ```
 * 边界：平台仍**不得**直接往频道推（C 方案不变）；这里只叫醒，发不发由祖师爷那轮决定。
 */
import { CHANNEL_BOT_NAME } from '@platform/ai/agent/roles/platformRoleNames'
import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendMergedVersion } from '../contracts/versionedAppend'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/** 改版叫醒的两态（记录在 `payload.revise.wake`）：待叫、已叫。没有这个键＝老单，不补。 */
export const REVISION_WAKE_PENDING = 'pending'
export const REVISION_WAKE_SENT = 'sent'

export type RevisionWakeInput = Readonly<{ workKey: string; version: number; title: string; body: string }>

/** 唤醒祖师爷那一条消息的全文（唯一一处；祖师爷照着调 `publish_revision`）。 */
export function revisionWakeTextOf(input: RevisionWakeInput): string {
  return [
    `改版已过终审：第 ${String(input.version)} 版（单号 ${input.workKey}）。`,
    `改后标题：${input.title}`,
    `改后正文：\n${input.body}`,
    '请调 `publish_revision({ workKey })` 发到读者频道；发完回一句「已发」即可，**不要把改后正文再贴一遍**（频道里只该有一条改版）。'
  ].join('\n')
}

/** 同一版重放用同一个幂等键：叫醒不重复、失败重试用同一个 requestId。 */
export function revisionWakeKeyOf(input: Readonly<{ workKey: string; version: number }>): string {
  return `revision-wake:${input.workKey}:v${String(input.version)}`
}

/** 叫醒一次（退避重试在 `wakeBypassBotByName` 里，同一个 requestId）。 */
export async function wakeRevisionOf(
  input: RevisionWakeInput,
  deps: Readonly<{ wake?: typeof wakeDshBotByName; log?: (event: string, fields: Record<string, unknown>) => void }> = {}
): Promise<Readonly<{ ok: true }> | Readonly<{ ok: false; code: string }>> {
  const wake = deps.wake ?? wakeDshBotByName
  const outcome = await wake({
    botName: CHANNEL_BOT_NAME,
    text: revisionWakeTextOf(input),
    idempotencyKey: revisionWakeKeyOf(input)
  }, deps.log === undefined ? {} : { log: deps.log })
  return outcome.ok ? { ok: true } : { ok: false, code: outcome.code }
}

type WakeStore = PostWorkLogStorePort

/**
 * 把叫醒状态写进**这一条记录**（不新开单/群）：`payload.revise.wake`。
 * 写法和投递结果（`payload.delivery`）同一条路——记录只能在这里加一版，平台不碰库。
 */
export function setRevisionWakeState(
  store: WakeStore,
  input: RevisionWakeInput,
  state: typeof REVISION_WAKE_PENDING | typeof REVISION_WAKE_SENT,
  reason?: string
): void {
  const latest = store.detail(input.workKey).items.at(-1)
  if (latest === undefined) return
  /**
   * 以**写这一刻**库里最新一版为底（2026-12-15：这条记录有多个写者，用开始时的快照重拼会把
   * `reviseChannel`／工作流字段冲掉）；版本号撞了重读重试。
   */
  appendMergedVersion(store, {
    workKey: input.workKey,
    revision: latest.revision + 1,
    actorKey: latest.actorKey,
    eventKind: latest.eventKind,
      streamLine: false,
    status: latest.status,
    occurredAt: latest.occurredAt,
    recordedAt: new Date().toISOString(),
    titleKey: latest.titleKey,
    titleParams: latest.titleParams as never,
    detailRef: { ...latest.detailRef }
  } as never, (base) => {
    const payload = base ?? {}
    const revise = typeof payload.revise === 'object' && payload.revise !== null ? payload.revise as Record<string, unknown> : {}
    return {
      ...payload,
      revise: {
        ...revise,
        wake: state,
        wakeAt: new Date().toISOString(),
        ...(reason === undefined ? {} : { wakeReason: reason })
      }
    }
  }, { fallbackRevision: latest.revision + 1 })
}

/** 从记录里取这一版要发的东西（启动补叫醒用）；不是 pending、或没有正文就跳过（不猜、不拼空稿）。 */
function pendingOf(item: Readonly<{ workKey: string; revision: number; payload?: Readonly<Record<string, unknown>> }>): RevisionWakeInput | undefined {
  const payload = item.payload ?? {}
  const revise = typeof payload.revise === 'object' && payload.revise !== null ? payload.revise as Record<string, unknown> : {}
  if (revise.wake !== REVISION_WAKE_PENDING) return undefined
  /**
   * 只认**改版**的投递轴（`revise.delivery`，带版本）；`payload.delivery` 是原帖那一份，
   * 拿它判会把「原帖已发」误当成「这一版改版已发」（2026-12-15 06:40 同一个坑）。
   */
  const revisionDelivery = typeof revise.delivery === 'object' && revise.delivery !== null ? revise.delivery as Record<string, unknown> : {}
  const version = typeof revise.version === 'number' ? revise.version : item.revision
  if (revisionDelivery.version === version && revisionDelivery.state === 'sent') return undefined
  const post = typeof payload.post === 'object' && payload.post !== null ? payload.post as Record<string, unknown> : {}
  const title = typeof post.title === 'string' ? post.title : ''
  const body = typeof post.body === 'string' ? post.body : ''
  if (body.trim() === '') return undefined
  return { workKey: item.workKey, version, title, body }
}

/**
 * 启动时补叫醒：把记录里 `revise.wake='pending'` 的再叫一次（同一个幂等键，不会重复叫）。
 * 成功写回 `pending → sent`；仍失败就留着 pending 并如实记日志（下次启动再试）。
 */
export async function resumePendingRevisionWakes(input: Readonly<{
  store: WakeStore
  log?: LogFn
  limit?: number
  wake?: typeof wakeDshBotByName
}>): Promise<number> {
  let items: readonly Readonly<{ workKey: string; revision: number; payload?: Readonly<Record<string, unknown>> }>[]
  try {
    items = input.store.list({ limit: input.limit ?? 50 }).items
  } catch (error) {
    input.log?.('warn', 'post-revise-wake-resume-unreadable', { message: error instanceof Error ? error.message : String(error) })
    return 0
  }
  let delivered = 0
  for (const item of items) {
    const wakeInput = pendingOf(item)
    if (wakeInput === undefined) continue
    const outcome = await wakeRevisionOf(wakeInput, {
      ...(input.wake === undefined ? {} : { wake: input.wake }),
      ...(input.log === undefined ? {} : {
        log: (event, fields) => input.log?.(fields.state === 'not-started' ? 'warn' : 'info', event, fields)
      })
    })
    if (!outcome.ok) {
      input.log?.('warn', 'post-revise-wake-resume-failed', { workKey: item.workKey, version: wakeInput.version, reason: outcome.code })
      continue
    }
    setRevisionWakeState(input.store, wakeInput, REVISION_WAKE_SENT)
    input.log?.('info', 'post-revise-wake-resumed', { workKey: item.workKey, version: wakeInput.version })
    delivered += 1
  }
  return delivered
}
