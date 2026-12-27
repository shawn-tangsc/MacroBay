// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  SafeWebSearchProviderView,
  WebSearchProviderStatus,
  WebSearchSettings
} from '@platform/ai/web-search/contracts/webSearchContracts'
import { createDefaultWebSearchSettings } from '@platform/ai/web-search/contracts/webSearchSettings'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'

import { platformText } from '../../../i18n/platformText'
import { WebSearchSettingsPage } from './WebSearchSettingsPage'

const labels = platformText['zh-CN'].webSearch
const RESET_AT = '2027-02-01T00:00:00.000Z'
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function provider(
  id: SafeWebSearchProviderView['id'],
  overrides: Partial<SafeWebSearchProviderView> = {}
): SafeWebSearchProviderView {
  const isFetch = id === 'fetch'
  const capabilities: SafeWebSearchProviderView['capabilities'] =
    id === 'jina'
      ? [
          { feature: 'searchKeywords', apiHost: 'https://s.jina.ai' },
          { feature: 'fetchUrls', apiHost: 'https://r.jina.ai' }
        ]
      : [{ feature: isFetch ? 'fetchUrls' : 'searchKeywords', apiHost: 'https://example.test' }]
  return {
    id,
    name: id === 'searxng' ? 'Searxng' : id === 'exa' ? 'Exa' : id === 'bocha' ? 'Bocha' : id === 'tavily' ? 'Tavily' : id === 'jina' ? 'Jina' : id === 'deepseek' ? 'DeepSeek' : 'Fetch',
    type: 'api',
    capabilities,
    enabled: !isFetch,
    apiHostByCapability: isFetch ? {} : { searchKeywords: 'https://example.test' },
    hasApiKey: !isFetch && id !== 'searxng',
    apiKeyPreview: '',
    hasBasicAuth: false,
    defaultForCapabilities: isFetch ? ['fetchUrls'] : [],
    phase: 0,
    implemented: true,
    ...overrides
  }
}

function search(
  status: WebSearchProviderStatus,
  inChain: boolean,
  position?: number,
  extra: Partial<NonNullable<SafeWebSearchProviderView['search']>> = {}
): NonNullable<SafeWebSearchProviderView['search']> {
  return {
    inChain,
    ...(position === undefined ? {} : { position }),
    status,
    autoManaged: false,
    ...extra
  }
}

function fullProviders(): SafeWebSearchProviderView[] {
  return [
    provider('searxng', { search: search('available', true, 1) }),
    provider('exa', { hasApiKey: true, search: search('available', true, 2) }),
    provider('bocha', { enabled: false, hasApiKey: false, search: search('disabled', false) }),
    provider('tavily', {
      hasApiKey: true,
      search: search('free_quota_exhausted', true, 4, { resetAt: RESET_AT })
    }),
    provider('jina', {
      hasApiKey: true,
      search: search('temporarily_unavailable', true, 5)
    }),
    provider('deepseek', {
      enabled: false,
      hasApiKey: false,
      search: search('available', true, 6, { autoManaged: true })
    }),
    provider('fetch', { enabled: true })
  ]
}

function settings(): WebSearchSettings {
  return {
    ...createDefaultWebSearchSettings(),
    defaultSearchProviderId: 'tavily',
    defaultFetchProviderId: 'fetch',
    providerOverrides: {
      searxng: { enabled: true },
      exa: { enabled: true },
      tavily: { enabled: true },
      jina: { enabled: true },
      fetch: { enabled: true }
    }
  }
}

async function mountPage(providers: SafeWebSearchProviderView[] = fullProviders()): Promise<HTMLElement> {
  const current = settings()
  Object.assign(window, {
    platform: {
      webSearch: {
        getSettings: async () => current,
        listProviders: async () => providers,
        updateSettings: async () => current,
        updateProvider: async (input: { providerId: string }) =>
          providers.find((item) => item.id === input.providerId) ?? providers[0],
        checkProvider: async () => ({ valid: true }),
        revealApiKey: async () => null
      },
      app: { openExternal: vi.fn() }
    }
  })
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(
    <ShellLanguageProvider language="zh-CN">
      <ShellTimeZoneProvider timeZone="UTC">
        <WebSearchSettingsPage language="zh-CN" />
      </ShellTimeZoneProvider>
    </ShellLanguageProvider>
  ))
  await settle()
  return container
}

async function click(container: ParentNode, selector: string): Promise<void> {
  const element = container.querySelector(selector)
  expect(element).not.toBeNull()
  await act(async () => element?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await settle()
}

async function openProviders(container: HTMLElement): Promise<void> {
  const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    .find((candidate) => candidate.textContent?.trim() === labels.providersTab)
  expect(tab).toBeDefined()
  await act(async () => tab?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await settle()
}

function visiblePanel(container: ParentNode): HTMLElement | null {
  return container.querySelector<HTMLElement>('.tabs__panel:not([hidden])')
}

async function settle(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

describe('web search chain settings UI', () => {
  it('removes the search default selector and summary while keeping fetch default', async () => {
    const container = await mountPage()
    const panel = visiblePanel(container)!
    expect(panel.querySelector('[data-web-search-default-select="searchKeywords"]')).toBeNull()
    expect(panel.querySelector('[data-web-search-default-select="fetchUrls"]')).not.toBeNull()
    expect(panel.querySelectorAll('[data-web-search-summary-chip]')).toHaveLength(5)
    expect(panel.textContent).not.toContain(labels.summaryDefaultSearch)

    await openProviders(container)
    const table = container.querySelector('[data-web-search-provider-table]')
    expect(table?.textContent).not.toContain(labels.defaultSearchBadge)
    expect(table?.textContent).toContain(labels.defaultFetchBadge)
  })

  it('renders the fixed chain order and status pills, and shows resetAt only when provided', async () => {
    const container = await mountPage()
    const panel = visiblePanel(container)!
    const chainItems = [...panel.querySelectorAll<HTMLElement>('[data-web-search-chain] [data-web-search-chain-provider]')]
    expect(chainItems.map((item) => item.getAttribute('data-web-search-chain-provider'))).toEqual([
      'searxng',
      'exa',
      'tavily',
      'jina',
      'deepseek'
    ])
    expect(panel.querySelector('[data-web-search-chain-title]')?.textContent).toBe(labels.searchChainTitle)

    const byId = (id: string): HTMLElement => chainItems.find((item) => item.getAttribute('data-web-search-chain-provider') === id)!
    expect(byId('searxng').textContent).toContain(labels.searchStatusAvailable)
    expect(byId('tavily').textContent).toContain(labels.searchStatusFreeQuotaExhausted)
    expect(byId('jina').textContent).toContain(labels.searchStatusTemporarilyUnavailable)
    expect(byId('tavily').querySelector('.status-pill')).not.toBeNull()

    const formatted = formatShellInstant(RESET_AT, { timeZone: 'UTC', locale: 'zh-CN' })
    expect(byId('tavily').textContent).toContain(labels.searchResetAt(formatted))
    expect(byId('jina').textContent).not.toContain(labels.searchResetAt(''))
  })

  it('shows per-provider status pills and keeps DeepSeek read-only without a drawer entry', async () => {
    const container = await mountPage()
    await openProviders(container)

    const row = (id: string): HTMLElement => container.querySelector<HTMLElement>(`[data-web-search-provider-row="${id}"]`)!
    expect(row('searxng').textContent).toContain(labels.searchStatusAvailable)
    expect(row('bocha').textContent).toContain(labels.searchStatusDisabled)
    expect(row('tavily').textContent).toContain(labels.searchStatusFreeQuotaExhausted)
    expect(row('jina').textContent).toContain(labels.searchStatusTemporarilyUnavailable)
    expect(row('deepseek').textContent).toContain(labels.searchStatusAvailable)
    expect(row('deepseek').textContent).toContain(labels.credentialManagedByModel)
    expect(row('deepseek').querySelector('.status-pill')).not.toBeNull()
    expect(container.querySelector('[data-web-search-configure="deepseek"]')).toBeNull()
  })

  it('keeps Exa and Bocha configurable with the API key field', async () => {
    for (const id of ['exa', 'bocha'] as const) {
      const container = await mountPage()
      await openProviders(container)
      expect(container.querySelector(`[data-web-search-configure="${id}"]`)).not.toBeNull()
      await click(container, `[data-web-search-configure="${id}"]`)
      const drawer = document.querySelector('.web-search-provider-drawer')
      expect(drawer, id).not.toBeNull()
      expect(drawer?.querySelector('.web-search-api-key-control'), id).not.toBeNull()
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
    }
  })

  it('marks an inactive DeepSeek row read-only with the model-settings hint', async () => {
    const providers = fullProviders().map((item) =>
      item.id === 'deepseek'
        ? {
            ...item,
            search: {
              inChain: false,
              status: 'inactive' as const,
              autoManaged: true
            }
          }
        : item
    )
    const container = await mountPage(providers)
    await openProviders(container)
    const deepseek = container.querySelector<HTMLElement>('[data-web-search-provider-row="deepseek"]')!
    expect(deepseek.textContent).toContain(labels.searchStatusInactive)
    expect(deepseek.querySelector('.web-search-provider-status')?.getAttribute('title')).toBe(labels.searchInactiveHint)
    expect(deepseek.textContent).toContain(labels.credentialManagedByModel)
    expect(container.querySelector('[data-web-search-configure="deepseek"]')).toBeNull()
  })

  it('shows the explicit empty-chain message in the chain card and summary', async () => {
    const providers = fullProviders().map((item) =>
      item.id === 'deepseek'
        ? { ...item, search: { ...search('inactive', false), autoManaged: true } }
        : item.id === 'fetch'
          ? item
          : { ...item, search: search('disabled', false) }
    )
    const container = await mountPage(providers)
    const panel = visiblePanel(container)!
    expect(panel.querySelector('[data-web-search-chain-empty]')?.textContent).toBe(labels.searchChainEmpty)
    expect(panel.querySelector('[data-web-search-summary-warning="searchKeywords"]')?.textContent)
      .toContain(labels.searchChainEmpty)
  })
})
