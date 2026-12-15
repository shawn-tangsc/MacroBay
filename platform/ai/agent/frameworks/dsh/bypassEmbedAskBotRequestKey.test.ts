import { describe, expect, it } from 'vitest'

import type { createAskBot } from './bypassEmbedAskBot.ts'
import { createAskBotTool } from './bypassEmbedAskBotTool.ts'
import { buildDataHandbook } from './bypassEmbedDataHandbook.ts'
import { buildChannelBotInstructions } from './bypassEmbedDsBotRosterInputs.ts'

/**
 * 发帖单号口径（Chief 2026-12-13 拍）：
 *
 * **单号＝这一次请求**——重试沿用同一个号；读者要重发同一素材时换号（`-r2`、`-r3`）。
 * 平台不自动派生：自动加后缀会把真重试也变成新单，幂等就没了；换号这一步交给模型。
 *
 * 模型能读到这条规则的地方只有两处：`ask_bot` 的 requestKey 说明（每次调工具都带着）
 * 与祖师爷的 instructions（数据常识 named 段）。两处都要有，缺一处就红——
 * 只写一处，模型换个会话就看不到（2026-12-13 真机：旧会话工具表不刷新）。
 */
const stub = {
  ask: async () => ({ ok: false as const, failure: { code: 'stub', text: '' } })
} as unknown as ReturnType<typeof createAskBot>

const requestKeyDescription = (): string => {
  const schema = createAskBotTool(stub, () => ['post']).inputSchema as {
    properties?: { requestKey?: { description?: unknown } }
  }
  const description = schema.properties?.requestKey?.description
  return typeof description === 'string' ? description : ''
}

describe('发帖单号：重试同号、重发换号（2026-12-13 Chief 定）', () => {
  it('同一素材第二次要帖必须带新后缀（重试沿用同号，重发 -r2/-r3，平台不自动派生）', () => {
    const description = requestKeyDescription()
    expect(description).toContain('重试沿用同一个号')
    expect(description).toContain('重发')
    expect(description).toContain('-r2')
    expect(description).toContain('-r3')
    expect(description).toContain('平台不自动派生')
  })

  it('祖师爷的 instructions（数据常识）里有同一条，不能只活在工具说明里', () => {
    const instructions = buildChannelBotInstructions({ sharedWriting: '' })
    expect(instructions).toContain('单号＝这一次请求')
    expect(instructions).toContain('重试沿用同一个号')
    expect(instructions).toContain('-r2')
    expect(instructions).toContain('平台不自动派生')
  })

  it('generic bot 的通用段不塞发帖单号规则（只有派活的那两只需要）', () => {
    expect(buildDataHandbook({ delegation: 'generic' })).not.toContain('单号＝这一次请求')
  })
})
