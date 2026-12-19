// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * 产品旧路径壳在调用方没传 `client` 时沿用旧实现的默认客户端：
 * 用产品 `createCrossAssetObservationClient()` 兜底，而不是把「没传」变成静默返回 `undefined`；
 * 调用方显式传入的客户端原样透传。
 */

const state = vi.hoisted(() => ({
  inputs: [] as Array<{ client?: unknown; asset: 'btc' | 'eth'; enabled?: boolean }>,
  defaultClient: { marker: 'product-default-client' }
}))

vi.mock('@capabilities/derivatives/ui', () => ({
  useCockpitQuote: (input: { client?: unknown; asset: 'btc' | 'eth'; enabled?: boolean }) => {
    state.inputs.push(input)
    return undefined
  }
}))

vi.mock('../../../shared/ipc/crossAssetObservationClient', () => ({
  createCrossAssetObservationClient: () => state.defaultClient
}))

import { useCockpitQuote } from './useCockpitQuote'

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  state.inputs.length = 0
})

async function render(input: { client?: unknown; asset: 'btc' | 'eth' }) {
  function Probe() {
    useCockpitQuote(input as Parameters<typeof useCockpitQuote>[0])
    return null
  }
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root!.render(createElement(Probe)) })
}

describe('product cockpit quote forwarding shell', () => {
  it('injects the product default client when the caller omits client', async () => {
    await render({ asset: 'btc' })
    expect(state.inputs).toHaveLength(1)
    expect(state.inputs[0]!.client).toBe(state.defaultClient)
  })

  it('passes an explicit client through unchanged', async () => {
    const explicit = { marker: 'explicit-client' }
    await render({ asset: 'eth', client: explicit })
    expect(state.inputs).toHaveLength(1)
    expect(state.inputs[0]!.client).toBe(explicit)
  })
})
