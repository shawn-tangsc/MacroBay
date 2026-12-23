// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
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
        data-open={String(props.open)}
        data-testid="settings-hub-drawer">
        <button data-testid="settings-hub-close" onClick={props.onClose as () => void} type="button">close</button>
      </div>
    }
  }
})

vi.mock('@capabilities/intelligence/ui', () => ({
  BazaarPageEntry: (props: { onOpenSettings?: () => void }) => (
    <button data-testid="bazaar-settings-entry" onClick={() => props.onOpenSettings?.()} type="button">settings</button>
  )
}))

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

import IntelligenceBazaarPage from './index'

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

describe('申猴 · 情报黑市页面的设置入口与宿主', () => {
  it('页面设置回调打开设置中心 module:intelligence（首项 news-sources）；关闭后回写 open=false', async () => {
    await mount(<IntelligenceBazaarPage />)
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="bazaar-settings-entry"]')!.click()
    })
    await flush()
    const latest = drawerProps.at(-1)!
    expect(latest.open).toBe(true)
    expect(latest.initialEntry).toBe('module:intelligence')
    expect(document.querySelector('[data-testid="settings-hub-drawer"]')?.getAttribute('data-entry')).toBe('module:intelligence')

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="settings-hub-close"]')!.click()
    })
    expect(drawerProps.at(-1)?.open).toBe(false)
  })

  it('页面不活动时不注册宿主：点齿轮没有副作用；切回活动后可正常打开', async () => {
    let active = false
    const render = async (): Promise<void> => {
      await act(async () => {
        root!.render(
          <ShellLanguageProvider language="zh-CN">
            <PageActivationProvider active={active}>
              <IntelligenceBazaarPage />
            </PageActivationProvider>
          </ShellLanguageProvider>
        )
      })
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await render()
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="bazaar-settings-entry"]')!.click()
    })
    await flush()
    // 不活动页的宿主没注册：openSettingsHub 返回 false，抽屉保持关闭且没有入口。
    expect(drawerProps.every((props) => props.open === false)).toBe(true)
    expect(document.querySelector('[data-testid="settings-hub-drawer"]')?.getAttribute('data-open')).toBe('false')

    active = true
    await render()
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="bazaar-settings-entry"]')!.click()
    })
    await flush()
    expect(drawerProps.at(-1)?.open).toBe(true)
    expect(drawerProps.at(-1)?.initialEntry).toBe('module:intelligence')
  })
})
