// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({
  ratioInput: undefined as { enabled: boolean; asset: 'btc' | 'eth' } | undefined,
  footprintInput: undefined as { enabled: boolean; asset: 'btc' | 'eth' } | undefined,
  liquidationInput: undefined as { enabled: boolean; asset: 'btc' | 'eth' } | undefined,
  drawer: undefined as Record<string, unknown> | undefined
}))

vi.mock('../read/useDashboardRatio', () => ({
  useDashboardRatio: (input: { enabled: boolean; asset: 'btc' | 'eth' }) => {
    captured.ratioInput = input
    return { state: { state: 'idle' }, reload: () => undefined }
  }
}))

vi.mock('../read/useDashboardFootprint', () => ({
  useDashboardFootprint: (input: { enabled: boolean; asset: 'btc' | 'eth' }) => {
    captured.footprintInput = input
    return { state: { state: 'idle' }, reload: () => undefined }
  }
}))

vi.mock('../read/useDashboardLiquidationOverlay', () => ({
  useDashboardLiquidationOverlay: (input: { enabled: boolean; asset: 'btc' | 'eth' }) => {
    captured.liquidationInput = input
    return { state: { state: 'idle' }, reload: () => undefined }
  }
}))

vi.mock('./CockpitDrawer', () => ({
  CockpitDrawer: (props: Record<string, unknown>) => {
    captured.drawer = props
    return null
  }
}))

import { CockpitSurface } from './CockpitSurface'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  captured.drawer = undefined
})

describe('C7-2 CockpitSurface', () => {
  it('defaults to BTC / 7d, reads through the package hooks and renders CockpitDrawer', async () => {
    const trigger = document.createElement('button')
    const onClose = () => undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root!.render(createElement(CockpitSurface, { onClose, returnFocusTo: trigger })))

    expect(captured.ratioInput).toEqual({ enabled: true, asset: 'btc' })
    expect(captured.footprintInput).toEqual({ enabled: true, asset: 'btc' })
    expect(captured.liquidationInput).toEqual({ enabled: false, asset: 'btc' })
    expect(captured.drawer).toMatchObject({
      asset: 'btc',
      window: '7d',
      onClose,
      returnFocusTo: trigger
    })
    expect(captured.drawer?.liquidation).toMatchObject({ enabled: false })
  })
})
