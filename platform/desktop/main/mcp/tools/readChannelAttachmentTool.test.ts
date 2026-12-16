import { describe, expect, it } from 'vitest'

import { contentAddressedBlobPolicy } from '../../../../storage/contentAddressedBlobs'
import {
  forgetInboundAttachmentRefsForTest,
  rememberInboundAttachmentRefs
} from '../../../../channels/channelAttachmentRefs'
import {
  READ_CHANNEL_ATTACHMENT_TOOL_NAME,
  createReadChannelAttachmentTool
} from './readChannelAttachmentTool'

/**
 * 读图工具 `read_channel_attachment`（用户 2026-12-14 真机：带图 + 配文，祖师爷完全不知道有图）。
 *
 * 四条边界：
 * 1. 按 ref 读回**同一份字节**（base64 解出来与写进去的完全相等），不重算、不压缩；
 * 2. ref 无效/过期、图片字节没落盘、读不到 → 如实回「读不到这张图」，不编；
 * 3. 只读、带上限（大小/次数），不落图片内容到日志；
 * 4. 模型读不了图时由 MCP 客户端如实投影成不可用说明；工具自己不描述图片内容。
 */
const bytesOf = (): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

const resultText = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
  result.content.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n')

const toolWith = (input: Readonly<{
  read?: (fileRef: string) => Promise<
    | { ok: true; bytes: Uint8Array; mime: string }
    | { ok: false; reasonCode: string }
  >
  now?: () => number
  maxReadsPerMinute?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}>) => createReadChannelAttachmentTool({
  read: input.read ?? (async () => ({ ok: true, bytes: bytesOf(), mime: 'image/png' })),
  ...(input.now === undefined ? {} : { now: input.now }),
  ...(input.maxReadsPerMinute === undefined ? {} : { maxReadsPerMinute: input.maxReadsPerMinute }),
  ...(input.log === undefined ? {} : { log: input.log })
})

describe('read_channel_attachment', () => {
  const setupRef = (): string => {
    forgetInboundAttachmentRefsForTest()
    rememberInboundAttachmentRefs([{
      kind: 'image',
      stableRef: 'telegram:file:abc',
      name: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: bytesOf().length,
      capture: { state: 'stored', fileRef: 'sha256:abc' }
    }])
    return 'telegram:file:abc'
  }

  it('按 ref 读回同一份字节：image 内容块里的 base64 解出来与原字节全等', async () => {
    const ref = setupRef()
    const tool = toolWith({})
    expect(tool.name).toBe(READ_CHANNEL_ATTACHMENT_TOOL_NAME)
    const result = await tool.call!({ ref })
    const image = result.content.find((part) => part.type === 'image') as { type: 'image'; data: string; mimeType: string } | undefined
    expect(image).toBeDefined()
    expect(image?.mimeType).toBe('image/png')
    expect(image?.data).toBe(b64(bytesOf()))
    expect(result.isError).toBeFalsy()
    // 工具自己不描述图片内容（不猜画面）。
    expect(resultText(result)).not.toMatch(/画面|截图里|显示/)
    // 看不到图时（模型读不了图）要求如实说，不假装。
    expect(resultText(result)).toContain('这条通道的模型读不了图')
  })

  it('ref 无效/过期 → 如实回「读不到这张图」，不编', async () => {
    setupRef()
    const tool = toolWith({})
    const result = await tool.call!({ ref: 'telegram:file:unknown' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('读不到这张图')
    expect(result.content.some((part) => part.type === 'image')).toBe(false)
  })

  it('只登记了引用、没有落盘字节 / 这次没取到 → 都如实回读不到（两句原因不同）', async () => {
    forgetInboundAttachmentRefsForTest()
    rememberInboundAttachmentRefs([
      { kind: 'image', stableRef: 'a', name: null, mimeType: 'image/png', sizeBytes: 1 },
      { kind: 'image', stableRef: 'b', name: null, mimeType: 'image/png', sizeBytes: 1, capture: { state: 'unreadable', reasonCode: 'attachment-download-failed' } },
      { kind: 'image', stableRef: 'c', name: null, mimeType: 'image/png', sizeBytes: 1, capture: { state: 'unavailable', reasonCode: 'attachment-too-large' } }
    ])
    const tool = toolWith({})
    const noBytes = await tool.call!({ ref: 'a' })
    const failed = await tool.call!({ ref: 'b' })
    const tooLarge = await tool.call!({ ref: 'c' })
    for (const result of [noBytes, failed, tooLarge]) {
      expect(result.isError).toBe(true)
      expect(resultText(result)).toContain('读不到这张图')
    }
    expect(resultText(noBytes)).toContain('没有落盘')
    expect(resultText(failed)).toContain('没取到')
    expect(resultText(tooLarge)).toContain('太大')
  })

  it('存储读失败 → 如实回读不到，不假装看过', async () => {
    const ref = setupRef()
    const tool = toolWith({ read: async () => ({ ok: false, reasonCode: 'file-missing' }) })
    const result = await tool.call!({ ref })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('读不到这张图')
  })

  it('超过大小上限 → 拒，不把超大数据塞回去', async () => {
    const ref = setupRef()
    const tool = toolWith({ read: async () => ({ ok: true, bytes: new Uint8Array(contentAddressedBlobPolicy.maxBytes + 1), mime: 'image/png' }) })
    const result = await tool.call!({ ref })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('太大')
  })

  it('次数上限：同一时间窗里读多了就拒', async () => {
    const ref = setupRef()
    let now = 0
    const tool = toolWith({ now: () => now, maxReadsPerMinute: 2 })
    const first = await tool.call!({ ref })
    const second = await tool.call!({ ref })
    expect(first.isError).toBeFalsy()
    expect(second.isError).toBeFalsy()
    const third = await tool.call!({ ref })
    expect(third.isError).toBe(true)
    expect(resultText(third)).toContain('上限')
    now += 61_000
    const later = await tool.call!({ ref })
    expect(later.isError).toBeFalsy()
  })

  it('不落图片原文到日志：只记状态与字节数', async () => {
    const ref = setupRef()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const tool = toolWith({ log: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }) })
    await tool.call!({ ref })
    const serialized = JSON.stringify(logs)
    expect(serialized).not.toContain(b64(bytesOf()))
    expect(logs[0]?.event).toBe('channel-attachment-read')
    expect(logs[0]?.fields?.sizeBytes).toBe(bytesOf().length)
  })

  it('没有 ref / 空 ref → 如实回读不到', async () => {
    const tool = toolWith({})
    const result = await tool.call!({})
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('读不到这张图')
  })

  it('注册点：旁路 MCP 工具清单里有它，但它不进产品只读工具表（快照工具表哈希不因此变）', async () => {
    const { createBypassMcpToolsProvider } = await import('../../composition/bypassMcpToolsProvider')
    const { resolveProductMcpTools } = await import('../../mcp/productMcpTools')
    let listed: (() => readonly { name: string }[]) | undefined
    const provider = createBypassMcpToolsProvider({
      log: () => undefined,
      line: () => undefined,
      startServer: async (server) => {
        listed = server.tools
        return { url: 'http://127.0.0.1:1', token: 't', port: 1 }
      },
      stopServer: async () => undefined
    })
    await provider.start()
    expect((listed?.() ?? []).map((entry) => entry.name)).toContain(READ_CHANNEL_ATTACHMENT_TOOL_NAME)
    // 快照哈希算的是 `resolveProductMcpTools()`（产品只读工具）；本工具是平台动作工具，不在里面。
    expect(resolveProductMcpTools().map((tool) => tool.name)).not.toContain(READ_CHANNEL_ATTACHMENT_TOOL_NAME)
  })
})
