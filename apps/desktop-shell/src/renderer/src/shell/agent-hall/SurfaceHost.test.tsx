// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'

import { SurfaceHost, type SurfaceLoaders } from './SurfaceHost'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
})

const surface: HallSurfaceDeclaration = {
  id: 'demo-surface',
  capabilityId: 'cap-a',
  kind: 'drawer',
  title: { 'zh-CN': '演示入口', 'en-US': 'Demo surface' },
  component: { module: './ui/DemoSurface', export: 'DemoSurface' }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function mount(loaders: SurfaceLoaders, onClose: () => void = () => undefined, returnFocusTo?: HTMLElement | null): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement('div', { 'data-surface-shell': '' },
    createElement('div', { 'data-sibling': '' }, 'main'),
    createElement(SurfaceHost, {
      surface,
      language: 'zh-CN',
      onClose,
      ...(returnFocusTo === undefined ? {} : { returnFocusTo }),
      loaders
    }))))
  await flush()
  return host
}

describe('C7-2 SurfaceHost', () => {
  it('lazy-loads the surface component, passes onClose/returnFocusTo and closes through it', async () => {
    let received: { onClose?: () => void; returnFocusTo?: HTMLElement | null } = {}
    const trigger = document.createElement('button')
    document.body.append(trigger)
    let closed = 0
    const Demo = (props: { onClose: () => void; returnFocusTo?: HTMLElement | null }) => {
      received = props
      return createElement('button', { type: 'button', 'data-demo-surface': 'ok', onClick: props.onClose }, 'surface')
    }
    const loaders: SurfaceLoaders = { 'cap-a/demo-surface': async () => Demo }
    const el = await mount(loaders, () => { closed += 1 }, trigger)
    const button = el.querySelector('[data-demo-surface="ok"]') as HTMLButtonElement | null
    expect(button).not.toBeNull()
    expect(received.returnFocusTo).toBe(trigger)
    await act(async () => button!.click())
    expect(closed).toBe(1)
  })

  it('shows an error state with retry when the loader rejects, and recovers on retry', async () => {
    let calls = 0
    const Demo = () => createElement('div', { 'data-demo-surface': 'recovered' }, 'ok')
    const loaders: SurfaceLoaders = {
      'cap-a/demo-surface': async () => {
        calls += 1
        if (calls === 1) throw new Error('chunk-load-failed')
        return Demo
      }
    }
    const el = await mount(loaders)
    const error = el.querySelector('.state-view[data-state="error"]')
    expect(error).not.toBeNull()
    expect(el.querySelector('aside.side-drawer')?.textContent).toContain('演示入口')
    // 加载/错误壳与成品同一档：inline 有遮罩、并把同级内容 inert。
    expect(el.querySelector('aside.side-drawer--overlay')).toBeNull()
    expect(el.querySelector('.side-drawer__scrim')).not.toBeNull()
    expect(el.querySelector('[data-sibling]')?.hasAttribute('inert')).toBe(true)
    expect(el.querySelector('[data-demo-surface]')).toBeNull()
    const retry = document.body.querySelector('.state-view__action') as HTMLButtonElement
    expect(retry).not.toBeNull()
    await act(async () => retry.click())
    await flush()
    expect(calls).toBe(2)
    expect(el.querySelector('[data-demo-surface="recovered"]')).not.toBeNull()
  })

  it('fails visibly when no loader is registered for the declared surface', async () => {
    const el = await mount({})
    expect(el.querySelector('.state-view[data-state="error"]')).not.toBeNull()
    expect(el.querySelector('.side-drawer__scrim')).not.toBeNull()
    expect(el.querySelector('[data-sibling]')?.hasAttribute('inert')).toBe(true)
  })
})
