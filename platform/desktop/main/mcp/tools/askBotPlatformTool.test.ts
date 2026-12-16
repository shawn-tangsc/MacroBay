import { describe, expect, it, vi } from 'vitest'

import { createAskBotPlatformTool, MACROBAY_MCP_CALLER } from './askBotPlatformTool'

/**
 * 合并之后（2026-12-10 用户拍板）这里钉三件事：
 *  1. 工具叫 `ask_bot`，与产品只读工具同一台 MCP 服务（清单去 `resolveBypassTools` 看）；
 *  2. 建它的时候**留一行** `ask-bot-transport { via:'macrobay-mcp', capability:null }`——
 *     这是「现在只有一台」的唯一证据，Chief 明确要求保留，不许在清理里删掉；
 *  3. 没有调用者身份了：固定记 `macrobay-mcp`，不假装知道是谁在派活（代价已写进提交说明）。
 */
describe('ask_bot 并入产品那台 MCP 服务', () => {
  it('工具名是 ask_bot，建的时候留下一行「只有一台」的证据', () => {
    const log = vi.fn()
    const tool = createAskBotPlatformTool({ log })
    expect(tool.name).toBe('ask_bot')
    expect(log).toHaveBeenCalledWith('ask-bot-transport', { via: 'macrobay-mcp', tool: 'ask_bot', capability: null })
  })

  it('没有调用者身份：固定值，不猜是谁（代价是任何 bot 调都算合法）', () => {
    expect(MACROBAY_MCP_CALLER).toBe('macrobay-mcp')
  })
})
