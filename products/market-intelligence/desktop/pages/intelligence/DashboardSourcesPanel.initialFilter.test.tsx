// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, describe, expect, it, vi, beforeEach } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { DashboardSourcesPanel } from './DashboardSourcesPanel'
import type { SettingsView } from '@capabilities/data-sources'

const VIEW: SettingsView = {
  groups: [{
    category: 'macro',
    providers: [
      {
        providerId: 'dashboard-provider', displayName: '看板源', category: 'macro', credential: 'none', healthMarker: 'none',
        sources: [{
          sourceId: 'd1', providerId: 'dashboard-provider', displayName: '看板源', agents: [], panels: ['dashboard'],
          visibility: 'visible', collection: 'adapter', kind: 'feed', capabilities: {}, readiness: 'live',
          enabled: true, healthState: 'healthy', healthMarker: 'none'
        }]
      }
    ]
  }],
  counts: { total: 1, enabled: 1, pending: 0, failed: 0 }
} as unknown as SettingsView

let root: Root | undefined

afterAll(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

beforeEach(() => {
  vi.spyOn(intelligenceSourcesClient, 'getSettingsView').mockImplementation(async () => VIEW)
  vi.spyOn(intelligenceSourcesClient, 'getPageState').mockImplementation(async () => ({ definitions: [], sourceHealthById: {} }) as never)
  vi.spyOn(intelligenceSourcesClient, 'listProfiles').mockImplementation(async () => [])
})

describe('the drawer sources panel', () => {
  it('renders the site-level source tree without the old business tabs', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(<ShellLanguageProvider language="zh-CN">
        <DashboardSourcesPanel />
      </ShellLanguageProvider>)
    })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const text = container.querySelector('.intelligence-catalog-pane')?.textContent ?? ''
    expect(text).toContain('看板源')
    expect(container.querySelectorAll('.intelligence-catalog-filters')).toHaveLength(0)
    expect(container.querySelectorAll('.business-settings__nav .intelligence-provider-row')).toHaveLength(0)
  })
})
