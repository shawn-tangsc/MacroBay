/**
 * 「这一单的留痕」只读口的装配（2026-12-15 用户：祖师爷要能报出每步交了什么）。
 *
 * 数据只在 `agent_hall_work_log` 里：同一条 workKey 的多版记录 + 最新那一版的 payload。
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
} from '@platform/ai/agent/capabilities/postGeneration'
import { postAgentInfoOf } from '../agents/agentDirectory'
import { appendWeMediaReviseLine } from '../candidates/streamLines'
import { setPostRevisionTargetReader, type PostRevisionTarget } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostLookup, type PostLookupEntry } from '@platform/ai/agent/capabilities/postGeneration'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendMergedVersion } from '../contracts/versionedAppend'

type DetailReader = Pick<PostWorkLogStorePort, 'detail'> & Partial<Pick<PostWorkLogStorePort, 'appendWorkLog' | 'list'>>

/** 生成帖子线的记录前缀：只认这一线，不掺别的模块。 */
const POSTGEN_PREFIX = 'postgen:'
/** 找单时最多看多少条折叠后的记录（够覆盖最近几十单）。 */
const SCAN = 100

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

/**
 * 最近的 postgen 单（按记录时间倒序）：`workLog.list` 已按 workKey 折叠，只取最新一版即可。
 * 读不到（没有 list 口）就返回空——调用方如实说查不到，不编。
 */
function recentOf(workLog: DetailReader, limit: number): readonly PostLookupEntry[] {
  const list = workLog.list
  if (list === undefined) return []
  const page = list({ limit: SCAN, reportableOnly: false, includeUnproductive: true })
  const rows: PostLookupEntry[] = []
  for (const item of page.items) {
    if (!item.workKey.startsWith(POSTGEN_PREFIX)) continue
    rows.push({
      workKey: item.workKey,
      groupName: textOf(item.detailRef.groupName),
      at: item.recordedAt
    })
  }
  rows.sort((left, right) => right.at.localeCompare(left.at))
  return rows.slice(0, limit)
}

export function registerPostRecordReader(input: Readonly<{ workLog: DetailReader }>): void {
  const recent = (limit: number): readonly PostLookupEntry[] => recentOf(input.workLog, limit)
  /**
   * 续单改版回频道（用户 2026-12-15 拍 C）：三件事都写这一条记录，不新开单/群。
   * 记录只能在这里写（平台不碰库）：记频道上下文、读待发改版、写投递结果。
   */
  const appendVersionWith = (
    workKey: string,
    patchOf: (latest: Readonly<Record<string, unknown>>, latestRevision: number) => Readonly<Record<string, unknown>>
  ): void => {
    const append = input.workLog.appendWorkLog
    if (append === undefined) return
    const latest = input.workLog.detail(workKey).items.at(-1)
    if (latest === undefined) return
    /**
     * 以**写这一刻**库里的最新一版为底（2026-12-15 真机：生成工作流还在写，它那一版会把这里记的
     * `reviseChannel` 冲掉；反过来这里也不能把它的 `news`／`steps` 冲掉）。版本号撞了就重读重试。
     */
    appendMergedVersion({
      appendWorkLog: append,
      ...(input.workLog.detail === undefined ? {} : { detail: input.workLog.detail })
    }, {
      workKey,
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
    } as never, (base) => ({ ...(base ?? {}), ...patchOf(base ?? {}, latest.revision) }), { fallbackRevision: latest.revision + 1 })
  }
  setPostRevisionChannelRecorder((workKey, ctx) => {
    appendVersionWith(workKey, () => ({ reviseChannel: { ...ctx } }))
  })
  setPostRevisionDraftReader((workKey) => {
    const latest = input.workLog.detail(workKey).items.at(-1)
    if (latest === undefined) return undefined
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const post = typeof payload.post === 'object' && payload.post !== null ? payload.post as Record<string, unknown> : {}
    const revise = typeof payload.revise === 'object' && payload.revise !== null ? payload.revise as Record<string, unknown> : {}
    const channel = typeof payload.reviseChannel === 'object' && payload.reviseChannel !== null ? payload.reviseChannel as Record<string, unknown> : {}
    const version = typeof revise.version === 'number' ? revise.version : latest.revision
    /**
     * **改版**的投递状态单独存 `payload.revise.delivery`（2026-12-15 06:40 真机）：
     * 以前这里读的是 `payload.delivery`——那是**原帖**的投递轴（41 版起就是 sent），
     * 于是 publish_revision 一进来就判「这一版已经发过了」，第 43 版连发都没发。
     * 现在只认「**当前这一版**」的改版投递：旧版本发过不算，原帖 sent 更不能拦。
     */
    const revisionDelivery = typeof revise.delivery === 'object' && revise.delivery !== null ? revise.delivery as Record<string, unknown> : {}
    const deliveredSameVersion = typeof revisionDelivery.version === 'number' && revisionDelivery.version === version
    return {
      workKey,
      version,
      title: textOf(post.title),
      body: textOf(post.body),
      ...(textOf(channel.conversationKey) === '' ? {} : { conversationKey: textOf(channel.conversationKey) }),
      delivered: deliveredSameVersion && revisionDelivery.state === 'sent'
    }
  })
  setPostRevisionDeliveryRecorder((workKey, state, reason) => {
    const latestBefore = input.workLog.detail(workKey).items.at(-1)
    const payloadBefore = (latestBefore?.payload ?? {}) as Readonly<Record<string, unknown>>
    const postBefore = typeof payloadBefore.post === 'object' && payloadBefore.post !== null
      ? payloadBefore.post as Record<string, unknown>
      : {}
    const reviseTitle = textOf(postBefore.title)
    appendVersionWith(workKey, (base, latestRevision) => {
      const revise = typeof base.revise === 'object' && base.revise !== null ? base.revise as Record<string, unknown> : {}
      const version = typeof revise.version === 'number' ? revise.version : latestRevision
      return {
        // 只写改版那一份，**不动** payload.delivery（原帖投递轴）。
        revise: {
          ...revise,
          delivery: { state, channel: 'phone', version, at: new Date().toISOString(), ...(reason === undefined ? {} : { reason }) }
        }
      }
    })
    if (state === 'failed') {
      appendWeMediaReviseLine({ title: reviseTitle, resultKey: 'reviseFailed', ...(reason === undefined ? {} : { reason }) })
    } else if (state === 'sent' || state === 'unconfirmed') {
      appendWeMediaReviseLine({ title: reviseTitle, resultKey: 'revisePublished' })
    }
  })

  setPostRecordReader((workKey: string): PostRecordView | undefined => {
    const detail = input.workLog.detail(workKey)
    const items = detail.items
    const latest = items.at(-1)
    if (latest === undefined) return undefined
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const historyLength = items.length
    const sourcePack = payload.sourcePack !== null && typeof payload.sourcePack === 'object' && !Array.isArray(payload.sourcePack)
      ? payload.sourcePack as Readonly<Record<string, unknown>>
      : undefined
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
      ...(deliveryOf(payload) === undefined ? {} : { delivery: deliveryOf(payload)! }),
      ...(sourcePack === undefined ? {} : { sourcePack })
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
    const reviewerName = postAgentInfoOf('zodiac-snake')?.title ?? ''
    return {
      roomId,
      ...(roomName === '' ? {} : { roomName }),
      writerName,
      ...(reviewerName === '' ? {} : { reviewerName })
    }
  })
  /**
   * 「按记录找单」（用户 2026-12-15：「明明群就在边上」「优先内存，内存找不到就去数据库」）。
   *
   * 票据是内存快路径、重启即失；这里用 `agent_hall_work_log` 兜底：
   * ```
   * latest          最新一条 postgen 记录（按记录时间倒序）
   * byGroup(query)  群名全等 → 前缀 → 包含；多条命中交调用方列出来让用户指
   * recentGroups    最近的生成帖子群（群名 + 单号）——祖师爷不在群里也能列出来
   * ```
   */
  setPostLookup({
    latest: () => recent(1).at(0)?.workKey,
    byGroup: (query: string) => {
      const text = query.trim()
      if (text === '') return []
      const all = recent(SCAN)
      const exact = all.filter((entry) => entry.groupName === text)
      if (exact.length > 0) return exact
      const prefix = all.filter((entry) => entry.groupName.startsWith(text))
      if (prefix.length > 0) return prefix
      return all.filter((entry) => entry.groupName.includes(text))
    },
    recentGroups: (limit: number) => recent(limit)
  })
}
