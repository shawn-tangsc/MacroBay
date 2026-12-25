/**
 * 「同一帖只投一次」的共用登记（2026-12-14 真机：同一单在频道里出现两条）。
 *
 * 这一单有两条投递路都往同一批已启用通道发：
 * ```
 * ① 群里上报结束 → post-generation.result 通知（带发送者头，但正文可能从某一棒原文切）；
 * ② 巳蛇自己调 publish_channel_post（正文干净，以前没有发送者头）。
 * ```
 * 两条各发一次，读者就在频道里看见两条。这里只记**平台内**的两件事：这一单的帖子是否已经发出去、
 * 最近一次发布（四值）的结局是什么。2026-12-25 §9.15：结束通知是否推过不再作为发布判据
 * （通知 ≠ 发布）；同单只投一次只认 `published`，失败/无通道不登记、可重试。
 *
 * 只在内存：进程重启就没了——重启丢单由启动清扫与兜底收口处理（那两条本来就不会重复投）。
 * 判据只按**单号**，不看正文内容；宁可少投一次也不拿内容猜。
 */
const published = new Set<string>()

/** 最近一次发布结局（四值）：记录里的 delivery 以它为准，不被通知投递结果覆盖（§9.15）。 */
export type PostPublishOutcome = Readonly<{
  status: 'sent' | 'failed' | 'no-channel' | 'unconfirmed'
  at: number
}>
const publishOutcomes = new Map<string, PostPublishOutcome>()

/** publish_channel_post 已经把这一单发到频道了。 */
export function wasPostPublishedOf(workKey: string): boolean {
  return published.has(workKey.trim())
}

export function markPostPublished(workKey: string): void {
  const key = workKey.trim()
  if (key !== '') published.add(key)
}

export function markPostPublishOutcome(workKey: string, outcome: PostPublishOutcome): void {
  const key = workKey.trim()
  if (key !== '') publishOutcomes.set(key, outcome)
}

export function lastPostPublishOutcomeOf(workKey: string): PostPublishOutcome | undefined {
  return publishOutcomes.get(workKey.trim())
}

/**
 * 持久已发布查询（§9.21）：重启后内存集合为空，同一单再调不能重发/重记账。
 * 由 we-media 装配注册（查发帖库 published 与工作记录 delivery sent/unconfirmed）；没注册退化为内存判据。
 */
export type PersistedPostPublished = Readonly<{
  status: 'sent' | 'unconfirmed'
  at?: number
  /** 已发版本成品（§9.23：重启/空 steps 终态合并时保留已发布 post）。 */
  post?: Readonly<{ title: string; body: string }>
}>

let persistedPublishedLookup: ((workKey: string) => PersistedPostPublished | undefined) | undefined
let persistedPostStateLookup: ((workKey: string) => string | undefined) | undefined

/** §9.34：发布工具闸门用——查这一单发帖库当前状态（ready/published/...）；没注册退化为未知。 */
export function setPersistedPostStateLookup(next: ((workKey: string) => string | undefined) | undefined): void {
  persistedPostStateLookup = next
}

export function persistedPostStateOf(workKey: string): string | undefined {
  const key = workKey.trim()
  if (key === '') return undefined
  try {
    return persistedPostStateLookup?.(key)
  } catch {
    return undefined
  }
}

export function setPersistedPostPublishedLookup(
  next: ((workKey: string) => PersistedPostPublished | undefined) | undefined
): void {
  persistedPublishedLookup = next
}

export function persistedPostPublishedOf(workKey: string): PersistedPostPublished | undefined {
  const key = workKey.trim()
  if (key === '') return undefined
  try {
    return persistedPublishedLookup?.(key)
  } catch {
    return undefined
  }
}

/** 用例用：清空。 */
export function forgetPostDeliveryOnceForTest(): void {
  published.clear()
  publishOutcomes.clear()
  persistedPublishedLookup = undefined
  persistedPostStateLookup = undefined
}

/**
 * 发送者头（`🐍 巳蛇 · 新闻编辑部`）：产品启动时注册一次，取法与推送那条同一处（角色表）。
 *
 * 为什么是注册位而不是平台自己拼：角色名与 emoji 的唯一真源在产品角色表，平台不许 import 产品代码；
 * 也不许在平台手写一份名字（改名就会漂）。
 */
let senderHeadProvider: (() => string) | null = null

export function setPostSenderHeadProvider(next: (() => string) | null): void {
  senderHeadProvider = next
}

/** 这一条帖子该带的那行头；没注册/取不到就空串（调用方据此不叠头）。 */
export function postSenderHeadOf(): string {
  const head = senderHeadProvider?.()?.trim() ?? ''
  return head
}
