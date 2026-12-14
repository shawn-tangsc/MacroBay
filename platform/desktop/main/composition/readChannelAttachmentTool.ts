/**
 * `read_channel_attachment`（用户 2026-12-14 真机：读者发「戌狗驾驶舱截图 + 一句话」，
 * 祖师爷只回了「我先看看…」——它完全不知道有图）。
 *
 * 这个工具补的是第二处断：入站附件字节其实已经落盘（Telegram 走 `channelAttachmentCapture`），
 * 只是没有任何一条路把它交给模型。这里给一只**只读**工具：
 * ```
 * 入参 ref（就是模型那一轮附件行里的 stableRef）
 * 取 ref → 入站登记里那条附件（capture 状态 + fileRef）
 * 读内容寻址 store → 同一份字节 → 作为 MCP image 内容块返回
 * ```
 *
 * 四条边界：
 * 1. **按 ref 读回同一份字节**：不重编码、不压缩、不让模型猜；
 * 2. **读不到就如实说**：ref 无效/过期、只登记没落盘、当时没取到、存储读失败、太大——都回
 *    「读不到这张图」并分原因，不编、不假装看过；
 * 3. **模型读不了图**：本工具返回的是 MCP 标准 image 块；当前模型是否声明图片输入由 DSH 侧的
 *    MCP 客户端做严格判定（不支持时会投影成不可用说明）。工具正文再明确要求：看不到图就如实说
 *    「这条通道的模型读不了图」，不要猜图里内容。
 * 4. **只读、带上限、不落原文**：大小上限跟 store 策略同源（2MB），读次数有每分钟上限；
 *    日志只记状态与字节数，绝不记图片内容/base64。
 */
import type { McpServerTool, McpToolCallResult } from '../../../mcp/server'
import { contentAddressedBlobPolicy } from '../../../storage/contentAddressedBlobs'
import { inboundAttachmentRefOf } from '../../../ai/agent-platform/channels/channelAttachmentRefs'
import type { InboundAttachmentRead } from '../../../ai/agent-platform/channels/channelAttachmentCapture'
import { READ_CHANNEL_ATTACHMENT_TOOL_NAME } from '../channelAttachmentTurnText'
import { getChannelAttachmentBlobStore } from './slots'

export { READ_CHANNEL_ATTACHMENT_TOOL_NAME }

export type ChannelAttachmentReadOutcome =
  | Readonly<{ ok: true; bytes: Uint8Array; mime: string }>
  | Readonly<{ ok: false; reasonCode: string }>

export type ReadChannelAttachmentDeps = Readonly<{
  /** 扣 ref 之外的读取：默认从内容寻址 store 读 fileRef。用例注入桩。 */
  read?: (fileRef: string) => Promise<ChannelAttachmentReadOutcome>
  now?: () => number
  /** 每分钟最多读几次（默认 10）。 */
  maxReadsPerMinute?: number
  /** 只记状态与字节数；绝不传图片内容。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

const DEFAULT_MAX_READS_PER_MINUTE = 10
const WINDOW_MS = 60_000

function failureOf(text: string, reasonCode: string): McpToolCallResult {
  return {
    isError: true,
    content: [{ type: 'text', text }],
    structuredContent: { state: 'unavailable', failureCode: reasonCode }
  }
}

async function readFromStore(fileRef: string): Promise<ChannelAttachmentReadOutcome> {
  try {
    const store = getChannelAttachmentBlobStore()
    const { readInboundAttachment } = await import('../../../ai/agent-platform/channels/channelAttachmentCapture')
    const read: InboundAttachmentRead = await readInboundAttachment(store, fileRef)
    if (read.state === 'bytes') return { ok: true, bytes: read.bytes, mime: read.mime }
    return { ok: false, reasonCode: read.state === 'unreadable' ? read.reasonCode : 'file-missing' }
  } catch (error) {
    return { ok: false, reasonCode: error instanceof Error ? error.message : String(error) }
  }
}

export function createReadChannelAttachmentTool(deps: ReadChannelAttachmentDeps = {}): McpServerTool {
  const now = deps.now ?? (() => Date.now())
  const maxReads = deps.maxReadsPerMinute ?? DEFAULT_MAX_READS_PER_MINUTE
  const readFile = deps.read ?? readFromStore
  const recentReads: number[] = []

  return {
    name: READ_CHANNEL_ATTACHMENT_TOOL_NAME,
    description:
      '按附件引用（ref）读取频道里读者发来的图片（只读）：把这张图作为图片内容交给你。'
      + '入参 ref 就是这一轮附件行里的 `ref=...`。'
      + '只读图片；不是图片的附件读不了。'
      + '如果返回「读不到这张图」，如实告诉读者读不到及原因，不要猜图里的内容；'
      + '如果工具结果里看不到图片（例如显示 image unavailable），如实说这条通道的模型读不了图，同样不要猜。',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: '这一轮附件行里的稳定引用（ref=...）。' }
      },
      required: ['ref'],
      additionalProperties: false
    },
    call: async (input: unknown): Promise<McpToolCallResult> => {
      const params = (input ?? {}) as { ref?: unknown }
      const ref = typeof params.ref === 'string' ? params.ref.trim() : ''
      if (ref === '') return failureOf('读不到这张图：没有给附件引用（ref）。', 'ref-missing')

      const attachment = inboundAttachmentRefOf(ref)
      if (attachment === undefined) {
        return failureOf('读不到这张图：这个附件引用无效或已过期（ref 不在当前这一轮消息里）。', 'ref-invalid-or-expired')
      }
      if (attachment.kind !== 'image') {
        return failureOf('读不到这张图：这个附件不是图片，读图工具只读图片。', 'not-an-image')
      }
      const capture = attachment.capture
      if (capture === undefined) {
        return failureOf('读不到这张图：这条消息只登记了引用，图片内容没有落盘。', 'not-stored')
      }
      if (capture.state === 'unavailable') {
        const reason = capture.reasonCode === 'attachment-too-large'
          ? '图片太大，超过大小上限'
          : capture.reasonCode === 'attachment-unsupported-type'
            ? '这类图片格式不支持'
            : '附件引用形状不对'
        return failureOf(`读不到这张图：${reason}。`, capture.reasonCode)
      }
      if (capture.state === 'unreadable') {
        return failureOf('读不到这张图：这次没取到（可重试）。', capture.reasonCode)
      }

      const at = now()
      for (let index = recentReads.length - 1; index >= 0; index -= 1) {
        if (at - recentReads[index]! >= WINDOW_MS) recentReads.splice(index, 1)
      }
      if (recentReads.length >= maxReads) {
        return failureOf('读不到这张图：这一分钟内读取次数到上限了，稍后再试。', 'read-limit-reached')
      }
      recentReads.push(at)

      const outcome = await readFile(capture.fileRef)
      if (!outcome.ok) {
        deps.log?.('channel-attachment-read', { state: 'unreadable', ref, reasonCode: outcome.reasonCode })
        return failureOf('读不到这张图：文件读不出来（可重试）。', outcome.reasonCode)
      }
      if (outcome.bytes.length > contentAddressedBlobPolicy.maxBytes) {
        deps.log?.('channel-attachment-read', { state: 'too-large', ref, sizeBytes: outcome.bytes.length })
        return failureOf('读不到这张图：图片太大，超过大小上限。', 'attachment-too-large')
      }
      const mime = outcome.mime.trim() !== '' ? outcome.mime : attachment.mimeType
      if (!(contentAddressedBlobPolicy.mimeTypes as readonly string[]).includes(mime)) {
        return failureOf(`读不到这张图：${mime} 不是能读的图片格式。`, 'unsupported-image-type')
      }
      deps.log?.('channel-attachment-read', { state: 'ok', ref, sizeBytes: outcome.bytes.length, mimeType: mime })
      return {
        content: [
          {
            type: 'text',
            text: `这张图（${mime}，${String(outcome.bytes.length)} 字节）已附上。`
              + '如果你看不到图片（例如只收到 image unavailable 提示），如实说这条通道的模型读不了图，不要猜图里的内容。'
          },
          { type: 'image', data: Buffer.from(outcome.bytes).toString('base64'), mimeType: mime }
        ],
        structuredContent: { state: 'ok', ref, mimeType: mime, sizeBytes: outcome.bytes.length }
      }
    }
  }
}
