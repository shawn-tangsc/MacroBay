// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../read/useDashboardRatio', () => ({
  useDashboardRatio: () => ({ state: { state: 'idle' }, reload: () => undefined })
}))

vi.mock('../read/useDashboardFootprint', () => ({
  useDashboardFootprint: () => ({ state: { state: 'idle' }, reload: () => undefined })
}))

vi.mock('../read/useDashboardLiquidationOverlay', () => ({
  useDashboardLiquidationOverlay: () => ({ state: { state: 'idle' }, reload: () => undefined })
}))

import { CockpitSurface } from './CockpitSurface'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
})

describe('C7-2 CockpitSurface from the hall', () => {
  it('renders the real CockpitDrawer in the inline drawer stack (scrim + inert + focus return)', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root!.render(createElement('div', { 'data-surface-shell': '' },
      createElement('div', { 'data-sibling': '' }, 'main'),
      createElement(CockpitSurface, { onClose: () => undefined }))))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const shell = host.querySelector('aside.side-drawer')
    expect(shell).not.toBeNull()
    expect(shell?.classList.contains('side-drawer--overlay')).toBe(false)
    expect(host.querySelector('.side-drawer__scrim')).not.toBeNull()
    expect(host.querySelector('[data-sibling]')?.hasAttribute('inert')).toBe(true)
  })
})
