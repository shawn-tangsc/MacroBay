import { describe, expect, it } from 'vitest'

import { createChannelDsBotRouteStore } from './channelDsBotRouteStore'

/**
 * 映射落盘：写进去读得回来、坏条目被丢掉、并且**只改一个频道不动别人**。
 */
function memoryStorage(initial: unknown = {}) {
  let value: unknown = initial
  const writes: unknown[] = []
  return {
    storage: {
      read: async () => value,
      write: async (next: unknown) => { value = next; writes.push(next) }
    },
    writes,
    snapshot: () => value
  }
}

describe('channel ds-bot route store', () => {
  it('stores and reads back one channel’s switch without touching the others', async () => {
    const memory = memoryStorage({ channels: { 'channel-b': { botName: '卯兔' } } })
    const store = createChannelDsBotRouteStore(memory.storage)

    await store.setLocal('channel-a', true)

    expect(await store.read()).toEqual({ 'channel-b': { botName: '卯兔' }, 'channel-a': { local: true } })
    expect(memory.snapshot()).toEqual({ channels: { 'channel-b': { botName: '卯兔' }, 'channel-a': { local: true } } })
  })

  it('drops junk instead of letting it steer the bridge', async () => {
    const store = createChannelDsBotRouteStore(memoryStorage({
      channels: { '': { local: true }, 'channel-a': { local: 'yes' }, 'channel-b': { local: true } }
    }).storage)
    expect(await store.read()).toEqual({ 'channel-b': { local: true } })
  })

  it('is idempotent: setting the same value twice writes the same document', async () => {
    const memory = memoryStorage({ channels: {} })
    const store = createChannelDsBotRouteStore(memory.storage)
    const first = await store.setBot('channel-a', '寅虎')
    const second = await store.setBot('channel-a', '寅虎')
    expect(second).toEqual(first)
    expect(memory.snapshot()).toEqual({ channels: { 'channel-a': { botName: '寅虎' } } })
  })

  it('stores the per-channel exec switch next to the route, and only for that channel', async () => {
    const memory = memoryStorage({ channels: { 'channel-a': { botName: '小道童一卦' } } })
    const store = createChannelDsBotRouteStore(memory.storage)
    await store.setExecAllowed('channel-b', true)
    expect(await store.read()).toEqual({
      'channel-a': { botName: '小道童一卦' },
      'channel-b': { execAllowed: true }
    })
    // 关掉 = 删掉覆盖，回到「不写就是 false」。
    expect(await store.setExecAllowed('channel-b', false)).toEqual({ 'channel-a': { botName: '小道童一卦' } })
  })
})
