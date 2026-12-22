// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SettingsHubAiAnalysis } from './SettingsHubAiAnalysis'
import { SettingsHubDrawer } from './SettingsHubDrawer'
import type { SettingsHubPaneState } from './settingsHubTypes'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@platform/desktop/ipc/invokeRegisteredMethod', () => ({ invokeRegisteredMethod: invoke }))

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  invoke.mockReset()
})

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

describe('SettingsHubAiAnalysis', () => {
  it('reads the shared analysis setting and saves the draft through the registered methods', async () => {
    invoke.mockImplementation(async (method: string, payload?: unknown) => {
      if (method === 'marketAnalysis.getSettings') return { enabled: true, updatedAt: '2026-12-19T00:00:00.000Z' }
      if (method === 'marketAnalysis.saveSettings') {
        const enabled = (payload as { enabled: boolean }).enabled
        return { enabled, updatedAt: '2026-12-19T00:01:00.000Z' }
      }
      throw new Error(`unexpected method: ${method}`)
    })
    let latest: SettingsHubPaneState | undefined
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(createElement(SettingsHubAiAnalysis, { onState: (state: SettingsHubPaneState) => { latest = state } }))
    })
    await flush()
    expect(invoke).toHaveBeenCalledWith('marketAnalysis.getSettings')
    expect(host.querySelector('.ant-switch')?.getAttribute('aria-checked')).toBe('true')
    expect(latest?.dirty).toBe(false)

    await act(async () => { host.querySelector<HTMLElement>('.ant-switch')?.click() })
    expect(latest?.dirty).toBe(true)
    expect(invoke).not.toHaveBeenCalledWith('marketAnalysis.saveSettings', expect.anything())
    await act(async () => { latest?.save?.() })
    await flush()
    expect(invoke).toHaveBeenCalledWith('marketAnalysis.saveSettings', { enabled: false })
    expect(latest?.dirty).toBe(false)
    expect(host.querySelector('.ant-switch')?.getAttribute('aria-checked')).toBe('false')
  })

  it('reports a save failure without pretending the new value was stored', async () => {
    invoke.mockImplementation(async (method: string) => {
      if (method === 'marketAnalysis.getSettings') return { enabled: true, updatedAt: '2026-12-19T00:00:00.000Z' }
      if (method === 'marketAnalysis.saveSettings') throw new Error('analysis-settings-unavailable')
      throw new Error(`unexpected method: ${method}`)
    })
    let latest: SettingsHubPaneState | undefined
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(createElement(SettingsHubAiAnalysis, { onState: (state: SettingsHubPaneState) => { latest = state } }))
    })
    await flush()
    await act(async () => { host.querySelector<HTMLElement>('.ant-switch')?.click() })
    await act(async () => { latest?.save?.() })
    await flush()
    expect(latest?.failure).toBe('保存失败，请重试。')
    expect(latest?.dirty).toBe(true)
    // 失败句上屏走平台 InlineNotice（danger 档，role="alert"），不是一行裸文字。
    const notice = host.querySelector('[data-inline-notice="danger"]')
    expect(notice?.getAttribute('role')).toBe('alert')
    expect(notice?.textContent).toContain('保存失败，请重试。')
  })

  it('shows an error state instead of drawing an off switch when the setting cannot be read', async () => {
    invoke.mockRejectedValue(new Error('analysis-settings-unavailable'))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(createElement(SettingsHubAiAnalysis)) })
    await flush()
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    expect(host.querySelector('.ant-switch')).toBeNull()
  })

  it('is reachable from the general group of the drawer', async () => {
    invoke.mockImplementation(async (method: string) => {
      if (method === 'marketAnalysis.getSettings') return { enabled: true, updatedAt: '2026-12-19T00:00:00.000Z' }
      throw new Error(`unexpected method: ${method}`)
    })
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(createElement(SettingsHubDrawer, { open: true, initialEntry: 'aiAnalysis', onClose: () => undefined }))
    })
    await flush()
    expect(document.body.querySelector('[data-settings-ai-analysis="true"]')).not.toBeNull()
    expect(document.body.textContent).toContain('AI 分析设置')
  })
})
