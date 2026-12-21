import { describe, expect, it } from 'vitest'

import {
  agentAvatarUrlOf,
  resetAgentAvatarUrlsForTests
} from '@platform/agent-hall/desktop/avatarUrls'

/**
 * 头像登记（2026-12-18 验收阻断 1）：注册由产品 manifest 的 `rendererBootModules` 在壳启动时加载；
 * 这里直接加载登记模块，核对 14 个 id 都有 URL 且互不重复。
 */
const ZODIAC_IDS = [
  'zodiac-rat',
  'zodiac-ox',
  'zodiac-tiger',
  'zodiac-rabbit',
  'zodiac-dragon',
  'zodiac-snake',
  'zodiac-horse',
  'zodiac-goat',
  'zodiac-monkey',
  'zodiac-rooster',
  'zodiac-dog',
  'zodiac-pig'
] as const

describe('殿与首页的 14 张头像登记', () => {
  it('页面模块加载后 12 生肖 + chief + channel-bot 都有 URL，且互不重复', async () => {
    resetAgentAvatarUrlsForTests()
    await import('./agentHallAvatars')
    const ids = [...ZODIAC_IDS, 'chief', 'channel-bot']
    const urls = ids.map((id) => agentAvatarUrlOf(id))
    expect(urls.every((url) => typeof url === 'string' && url.trim() !== '')).toBe(true)
    expect(new Set(urls).size).toBe(ids.length)
  })
})
