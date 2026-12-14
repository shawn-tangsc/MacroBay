/**
 * 「这一单的留痕」只读口的装配（2026-12-15 用户：祖师爷要能报出每步交了什么）。
 *
 * 数据只在 `mi_work_log` 里：同一条 workKey 的多版记录 + 最新那一版的 payload。
 * 这里只做**投影**（payload → 可读形状），不做任何写、不判成败、不改原文。
 *
 * 三条口径：
 * 1. **原样**：每步 `data` 是业务写进 payload 的原文，这里不摘要、不截断；
 * 2. **缺就是缺**：开工前某项是 `null` 就原样是 `null`（展示层写「未记录」），不拿正文反推；
 * 3. 查不到（没这条记录 / payload 里没有需要的块）→ 返回 undefined，调用方照实说查不到。
 */
import {
  setPostRecordReader,
  setPostRevisionChannelRecorder,
  setPostRevisionDeliveryRecorder,
  setPostRevisionDraftReader,
  type PostRecordView
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'
import { allAgentRoles } from '../../../contracts/agentRoles'
import { setPostRevisionTargetReader, type PostRevisionTarget } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import type { WorkLogStore } from '../store/workLogStore'

type DetailReader = Pick<WorkLogStore, 'detail'> & Partial<Pick<WorkLogStore, 'appendWorkLog'>>

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 每步：时刻 · 谁 · 步骤名 · 原文（原样）。 */
function stepsOf(payload: Readonly<Record<string, unknown>>): PostRecordView['steps'] {
  const raw = payload.steps
  if (!Array.isArray(raw)) return []
  const out: { at: string; actor: string; name?: string; data: string }[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const step = item as Record<string, unknown>
    const data = textOf(step.data)
    if (data === '') continue
    const name = textOf(step.name)
    out.push({
      at: textOf(step.at),
      actor: textOf(step.actor),
      ...(name === '' ? {} : { name }),
      data
    })
  }
  return out
}

/** 开工前各项：键 → 原文 or null（null 表示没交，不反推）。 */
function prepOf(payload: Readonly<Record<string, unknown>>): Record<string, string | null> | undefined {
  const raw = payload.prep
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, string | null> = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    out[name] = typeof value === 'string' && value.trim() !== '' ? value : null
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/** 审稿那几段：payload.reviews.{card,draft,title}.data 原样取出。 */
function reviewsOf(payload: Readonly<Record<string, unknown>>): PostRecordView['reviews'] {
  const raw = payload.reviews
  if (typeof raw !== 'object' || raw === null) return undefined
  const out: { kind: string; data: string }[] = []
  for (const [kind, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const data = textOf((value as Record<string, unknown>).data)
    if (data === '') continue
    out.push({ kind, data })
  }
  return out.length === 0 ? undefined : out
}

function deliveryOf(payload: Readonly<Record<string, unknown>>): string | undefined {
  const status = textOf(payload.deliveryStatus)
  return status === '' ? undefined : status
}

export function registerPostRecordReader(input: Readonly<{ workLog: DetailReader }>): void {
  /**
   * 续单改版回频道（用户 2026-12-15 拍 C）：三件事都写这一条记录，不新开单/群。
   * 记录只能在这里写（平台不碰库）：记频道上下文、读待发改版、写投递结果。
   */
  const appendVersionWith = (workKey: string, patch: Readonly<Record<string, unknown>>): void => {
    const append = input.workLog.appendWorkLog
    if (append === undefined) return
    const latest = input.workLog.detail(workKey).items.at(-1)
    if (latest === undefined) return
    const base = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    append({
      workKey,
      revision: latest.revision + 1,
      actorKey: latest.actorKey,
      eventKind: latest.eventKind,
      status: latest.status,
      occurredAt: latest.occurredAt,
      recordedAt: new Date().toISOString(),
      titleKey: latest.titleKey,
      titleParams: latest.titleParams,
      detailRef: { ...latest.detailRef },
      payload: { ...base, ...patch } as never
    } as never)
  }
  setPostRevisionChannelRecorder((workKey, ctx) => {
    appendVersionWith(workKey, { reviseChannel: { ...ctx } })
  })
  setPostRevisionDraftReader((workKey) => {
    const latest = input.workLog.detail(workKey).items.at(-1)
    if (latest === undefined) return undefined
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const post = typeof payload.post === 'object' && payload.post !== null ? payload.post as Record<string, unknown> : {}
    const revise = typeof payload.revise === 'object' && payload.revise !== null ? payload.revise as Record<string, unknown> : {}
    const channel = typeof payload.reviseChannel === 'object' && payload.reviseChannel !== null ? payload.reviseChannel as Record<string, unknown> : {}
    const delivery = typeof payload.delivery === 'object' && payload.delivery !== null ? payload.delivery as Record<string, unknown> : {}
    return {
      workKey,
      version: typeof revise.version === 'number' ? revise.version : latest.revision,
      title: textOf(post.title),
      body: textOf(post.body),
      ...(textOf(channel.conversationKey) === '' ? {} : { conversationKey: textOf(channel.conversationKey) }),
      delivered: delivery.state === 'sent'
    }
  })
  setPostRevisionDeliveryRecorder((workKey, state, reason) => {
    appendVersionWith(workKey, {
      delivery: { state, channel: 'phone', at: new Date().toISOString(), ...(reason === undefined ? {} : { reason }) }
    })
  })

  setPostRecordReader((workKey: string): PostRecordView | undefined => {
    const detail = input.workLog.detail(workKey)
    const items = detail.items
    const latest = items.at(-1)
    if (latest === undefined) return undefined
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const historyLength = items.length
    return {
      latest: {
        revision: latest.revision,
        status: latest.status,
        object: textOf(latest.titleParams?.object),
        at: latest.recordedAt
      },
      versions: historyLength,
      steps: stepsOf(payload),
      ...(prepOf(payload) === undefined ? {} : { prep: prepOf(payload)! }),
      ...(reviewsOf(payload) === undefined ? {} : { reviews: reviewsOf(payload)! }),
      ...(deliveryOf(payload) === undefined ? {} : { delivery: deliveryOf(payload)! })
    }
  })
  /**
   * 续单改稿的目标（用户 2026-12-15 拍 A）：roomId 取记录 detailRef；写手取 payload.plan.writer 或步骤表里写手那一步。
   * 两者取不到就返回 undefined —— 调用方据此说「群不在了 / 找不到写手」，绝不猜。
   */
  setPostRevisionTargetReader((workKey: string): PostRevisionTarget | undefined => {
    const detail = input.workLog.detail(workKey)
    const latest = detail.items.at(-1)
    if (latest === undefined) return undefined
    const roomId = textOf(latest.detailRef.roomId)
    if (roomId === '') return undefined
    const roomName = textOf(latest.detailRef.groupName)
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const plan = typeof payload.plan === 'object' && payload.plan !== null ? payload.plan as Record<string, unknown> : {}
    const writerName = textOf(plan.writer)
    // 审稿人固定是巳蛇（这条线的属主）：平台不回写手名字，这里从角色表取，不手写死。
    const reviewerName = allAgentRoles.find((role) => role.agentId === 'zodiac-snake')?.title ?? ''
    return {
      roomId,
      ...(roomName === '' ? {} : { roomName }),
      writerName,
      ...(reviewerName === '' ? {} : { reviewerName })
    }
  })
}
