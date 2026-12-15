// @vitest-environment happy-dom

import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDefaultAppSettings, type AppSettings } from '@platform/settings/schema/appSettings'

import { platformText } from '../i18n/platformText'
import { AppShellPreferencesPane } from './AppShellPreferencesPane'

const text = platformText['zh-CN']
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount() {
  const onUpdateNetworkSettings = vi.fn(async () => undefined)

  function Harness() {
    const [settings, setSettings] = useState<AppSettings>(() => createDefaultAppSettings())
    return createElement(AppShellPreferencesPane, {
      text,
      settings,
      noticeText: null,
      resolveText: (key: string) => key,
      proxySelfTest: { running: false, result: null },
      proxySelfTestView: null,
      onUpdateSettings: vi.fn(async () => undefined),
      onUpdateNetworkSettings,
      onDraftSettingsChange: setSettings,
      onRunProxySelfTest: vi.fn(async () => undefined)
    })
  }

  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(Harness))
  })
  return { container, onUpdateNetworkSettings }
}

async function chooseCustom(container: HTMLElement) {
  const selector = [...container.querySelectorAll<HTMLElement>('.ant-select-selector')].find((node) =>
    node.textContent?.includes(text.preferences.proxySystem)
  )
  expect(selector).not.toBeNull()
  await act(async () => {
    selector?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await Promise.resolve()
  })
  const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')].find(
    (node) => node.textContent?.trim() === text.preferences.proxyCustom
  )
  expect(option).toBeTruthy()
  await act(async () => {
    option?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Promise.resolve()
  })
}

describe('自定义代理模式切换', () => {
  it('选到自定义先显示地址框，不因空地址被拒而卡死；地址失焦后再保存', async () => {
    const { container, onUpdateNetworkSettings } = await mount()
    expect(container.textContent).not.toContain(text.preferences.proxyAddress)

    await chooseCustom(container)

    // 切模式那一刻不送空地址：否则主进程按 empty 拒绝，地址框永远出不来。
    expect(onUpdateNetworkSettings).not.toHaveBeenCalled()
    expect(container.textContent).toContain(text.preferences.proxyAddress)

    const input = container.querySelector<HTMLInputElement>(`input[placeholder="${text.preferences.proxyAddressPlaceholder}"]`)
    expect(input).not.toBeNull()
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setValue?.call(input, 'http://127.0.0.1:7890')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
      input!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await Promise.resolve()
    })
    expect(onUpdateNetworkSettings).toHaveBeenCalledWith({
      proxyMode: 'custom',
      proxyUrl: 'http://127.0.0.1:7890'
    })
  })
})
