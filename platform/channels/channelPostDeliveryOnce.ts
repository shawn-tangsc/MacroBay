/**
 * 「同一帖只投一次」的共用登记（2026-12-14 真机：同一单在频道里出现两条）。
 *
 * 这一单有两条投递路都往同一批已启用通道发：
 * ```
 * ① 群里上报结束 → post-generation.result 通知（带发送者头，但正文可能从某一棒原文切）；
 * ② 巳蛇自己调 publish_channel_post（正文干净，以前没有发送者头）。
 * ```
 * 两条各发一次，读者就在频道里看见两条。这里只记**平台内**的两件事：这一单的帖子是否已经发出去、
 * 结束通知是否已经推过。两条路共用这一份登记，先到的那条投递，后到的不再投。
 *
 * 只在内存：进程重启就没了——重启丢单由启动清扫与兜底收口处理（那两条本来就不会重复投）。
 * 判据只按**单号**，不看正文内容；宁可少投一次也不拿内容猜。
 */
const published = new Set<string>()
const notified = new Set<string>()

/** publish_channel_post 已经把这一单发到频道了。 */
export function wasPostPublishedOf(workKey: string): boolean {
  return published.has(workKey.trim())
}

export function markPostPublished(workKey: string): void {
  const key = workKey.trim()
  if (key !== '') published.add(key)
}

/** 结束通知（post-generation.result）已经推过这一单。 */
export function wasPostNotifiedOf(workKey: string): boolean {
  return notified.has(workKey.trim())
}

export function markPostNotified(workKey: string): void {
  const key = workKey.trim()
  if (key !== '') notified.add(key)
}

/** 用例用：清空。 */
export function forgetPostDeliveryOnceForTest(): void {
  published.clear()
  notified.clear()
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
