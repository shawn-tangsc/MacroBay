// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@platform/desktop/ipc/invokeRegisteredMethod', () => ({
  invokeRegisteredMethod: (...args: unknown[]) => mocks.invoke(...args)
}))

import { PolicyPathSurface } from './PolicyPathSurface'

let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  mocks.invoke.mockReset()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
})

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function mount(): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement('div', { 'data-policy-surface-shell': '' },
    createElement('div', { 'data-sibling': '' }, 'main'),
    createElement(PolicyPathSurface, { onClose: () => undefined }))))
  await flush()
  return host
}

const reading = {
  meetingDate: '2027-01-27',
  daysUntilMeeting: 50,
  hasProjectionMaterials: false,
  phase: { kind: 'normal' as const },
  staleness: 'unavailable' as const
}

describe('C7-2 PolicyPathSurface', () => {
  it('reads inside the package and renders PolicyPathDrawer when a reading is available', async () => {
    mocks.invoke.mockResolvedValue({
      state: 'available',
      asOf: '2026-12-20T00:00:00.000Z',
      reading
    })
    const el = await mount()
    expect(mocks.invoke).toHaveBeenCalledWith('intelligence.macro.policyPath.read', expect.anything())
    const shell = el.querySelector('aside.side-drawer')
    expect(shell).not.toBeNull()
    expect(shell?.classList.contains('side-drawer--overlay')).toBe(false)
    expect(el.querySelector('.side-drawer__scrim')).not.toBeNull()
    expect(el.querySelector('[data-sibling]')?.hasAttribute('inert')).toBe(true)
    expect(shell?.textContent).toContain('利率路径')
    expect(el.querySelector('.state-view[data-state="error"]')).toBeNull()
  })

  it('shows an error state with retry when the reading is unavailable', async () => {
    mocks.invoke.mockResolvedValue({ state: 'unavailable', failureCode: 'no-meeting' })
    const el = await mount()
    expect(el.querySelector('.state-view[data-state="error"]')).not.toBeNull()
    expect(el.querySelector('.state-view__action')).not.toBeNull()
    expect(el.querySelector('aside.side-drawer')?.classList.contains('side-drawer--overlay')).toBe(false)
    expect(el.querySelector('.side-drawer__scrim')).not.toBeNull()
    expect(el.querySelector('[data-sibling]')?.hasAttribute('inert')).toBe(true)
    expect(el.querySelector('aside.side-drawer')?.textContent).toContain('利率路径')
  })
})
