import { afterEach, describe, expect, it, vi } from 'vitest'

import { OX_DIVISION_IPC_METHODS } from '../../contracts/oxDivisionIpc'
import { createOxDivisionClient } from './oxDivisionClient'

const members = [{ memberId: 'm-1', name: '小弟一', duty: '取证', status: 'idle' }]

function invoke(value: unknown) {
  const products = { invoke: vi.fn(async () => value) }
  vi.stubGlobal('window', { platform: { products } })
  return products
}

afterEach(() => vi.unstubAllGlobals())

describe('ox division renderer client', () => {
  it('按能力契约的方法名调用（路由由平台查生成表），返回成员名单', async () => {
    const products = invoke({ state: 'available', members })
    await expect(createOxDivisionClient().members()).resolves.toEqual(members)
    expect(products.invoke).toHaveBeenCalledWith('market-intelligence', OX_DIVISION_IPC_METHODS.members, {})
  })

  it('读不到（unavailable）抛出具名原因，不把失败当成空数组', async () => {
    invoke({ state: 'unavailable', reasonCode: 'ox-division-members-unreadable' })
    await expect(createOxDivisionClient().members()).rejects.toThrow('ox-division-unavailable:ox-division-members-unreadable')
  })
})
