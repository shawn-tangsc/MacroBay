// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

const drawerProps = vi.hoisted(() => [] as Array<Record<string, unknown>>)

vi.mock('@capabilities/settings-hub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capabilities/settings-hub/ui')>()
  return {
    ...actual,
    SettingsHubDrawer: (props: Record<string, unknown>) => {
      drawerProps.push(props)
      return <div
        data-entry={String(props.initialEntry ?? '')}
        data-focus={String(props.initialFocusTarget ?? '')}
        data-open={String(props.open)}
        data-testid="settings-hub-drawer">
        <button data-testid="settings-hub-close" onClick={props.onClose as () => void} type="button">close</button>
      </div>
    }
  }
})

vi.mock('../../settings/intelligence-sources/sourcesUiRuntime', () => ({
  useSourcesUiRuntime: () => ({})
}))

vi.mock('@capabilities/data-sources/ui', () => ({
  intelligenceSourcesClient: { getSettingsView: async () => ({ groups: [] }) }
}))

vi.mock('@capabilities/derivatives/ui', () => ({
  derivativesText: {
    'zh-CN': { failureReasons: {} },
    'en-US': { failureReasons: {} }
  }
}))

import { openSettingsHub } from '@capabilities/settings-hub/ui'
import { SettingsHubHost, SettingsHubMount } from './SettingsHubMount'

let root: Root | undefined

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => current.unmount())
  }
  drawerProps.length = 0
  document.body.replaceChildren()
})

async function mount(element: ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN">{element}</ShellLanguageProvider>)
  })
  return host
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

describe('crypto 产品根 settings-hub 宿主', () => {
  it('SettingsHubHost 挂载注册宿主、卸载注销：无宿主返回 false，有宿主透传请求对象', async () => {
    const onRequest = vi.fn()
    expect(openSettingsHub({ entry: 'module:retrospect', focusTarget: 'okx-primary' })).toBe(false)

    await mount(<SettingsHubHost onRequest={onRequest} />)
    const request = {
      entry: 'module:retrospect' as const,
      settingId: 'exchange-connections',
      focusTarget: 'okx-primary'
    }
    expect(openSettingsHub(request)).toBe(true)
    expect(onRequest).toHaveBeenCalledWith(request)

    const current = root
    root = undefined
    await act(async () => current!.unmount())
    onRequest.mockClear()
    expect(openSettingsHub(request)).toBe(false)
    expect(onRequest).not.toHaveBeenCalled()
  })

  it('SettingsHubMount 把入口与 focusTarget 透传给 SettingsHubDrawer；重建只保留一只抽屉；关闭回调生效', async () => {
    const onClose = vi.fn()
    const host = await mount(
      <SettingsHubMount
        initialEntry="module:retrospect"
        initialFocusTarget="okx-primary:trade-sync"
        onClose={onClose}
        open
        requestKey={1} />
    )
    await flush()
    let drawers = host.querySelectorAll('[data-testid="settings-hub-drawer"]')
    expect(drawers).toHaveLength(1)
    expect(drawers[0]?.getAttribute('data-open')).toBe('true')
    expect(drawers[0]?.getAttribute('data-entry')).toBe('module:retrospect')
    expect(drawers[0]?.getAttribute('data-focus')).toBe('okx-primary:trade-sync')

    await act(async () => {
      root!.render(
        <ShellLanguageProvider language="zh-CN">
          <SettingsHubMount initialEntry="sources" onClose={onClose} open requestKey={2} />
        </ShellLanguageProvider>
      )
    })
    await flush()
    drawers = host.querySelectorAll('[data-testid="settings-hub-drawer"]')
    expect(drawers).toHaveLength(1)
    expect(drawers[0]?.getAttribute('data-entry')).toBe('sources')
    expect(drawers[0]?.getAttribute('data-focus')).toBe('')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="settings-hub-close"]')!.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
