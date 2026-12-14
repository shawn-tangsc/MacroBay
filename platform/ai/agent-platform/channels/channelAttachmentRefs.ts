/**
 * 入站附件引用的进程内登记（用户 2026-12-14 真机：读者发图 + 配文，祖师爷完全不知道有图）。
 *
 * 为什么要有这一张表：`read_channel_attachment` 工具只拿到模型给的一个 `ref`（稳定引用），
 * 要把它变成可读字节，得知道「这一条引用对应的 capture 状态与 fileRef」——那几样只在
 * 入站那一轮的 `ChannelInboundPayload.attachments` 里出现过一次，用完就丢。
 * 所以 coordinator 解出 payload 时把附件登记下来，工具按 ref 来取；取不到就是「读不到这张图」。
 *
 * 边界：只登记引用与落盘状态，**不存字节**（字节在内容寻址 store 里）；有上限，先进先出淘汰；
 * 不落日志、不跨进程。进程重启后旧 ref 读不到，如实回读不到，不猜。
 */
import type { ChannelInboundPayload } from './ChannelInboundContracts'

export type ChannelInboundAttachmentRef = ChannelInboundPayload['attachments'][number]

/** 上限：最多留最近 200 条入站附件引用（进程内排障/读取够用，不无限长）。 */
const MAX_REMEMBERED_ATTACHMENT_REFS = 200

const refs = new Map<string, ChannelInboundAttachmentRef>()

/** 协调器解出入站 payload 时调一次：按稳定引用登记（重复引用以后一条为准）。 */
export function rememberInboundAttachmentRefs(attachments: readonly ChannelInboundAttachmentRef[]): void {
  for (const attachment of attachments) {
    const ref = attachment.stableRef.trim()
    if (ref === '') continue
    refs.delete(ref)
    refs.set(ref, attachment)
  }
  while (refs.size > MAX_REMEMBERED_ATTACHMENT_REFS) {
    const oldest = refs.keys().next().value
    if (oldest === undefined) break
    refs.delete(oldest)
  }
}

/** 工具按 ref 取：没有就是 undefined（调用方如实回「读不到这张图」）。 */
export function inboundAttachmentRefOf(ref: string): ChannelInboundAttachmentRef | undefined {
  const key = ref.trim()
  return key === '' ? undefined : refs.get(key)
}

/** 用例用：清空登记。 */
export function forgetInboundAttachmentRefsForTest(): void {
  refs.clear()
}
