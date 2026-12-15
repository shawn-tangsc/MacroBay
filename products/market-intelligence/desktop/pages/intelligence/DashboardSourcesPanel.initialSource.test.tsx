// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import type { SettingsView } from '../../../service/intelligence/application/sourceProjection'
import { DashboardSourcesPanel } from './DashboardSourcesPanel'

vi.mock('../../settings/intelligence-sources/useIntelligenceSourcesSettings', () => ({
  useIntelligenceSourcesSettings: () => ({
    settingsView: VIEW,
    definitions: [],
    profiles: [],
    updateSourceProfile: () => undefined,
    toggleSourceEnabled: async () => true,
    runSourceNow: async () => undefined,
    setDraftDirty: () => undefined
  })
}))

const VIEW: SettingsView = {
  groups: [{
    category: 'macro',
    providers: [
      {
        providerId: 'first-provider', displayName: '第一个源', category: 'macro', credential: 'none', healthMarker: 'none',
        sources: [{
          sourceId: 'first-source', providerId: 'first-provider', displayName: '第一个源', agents: [], panels: [],
          visibility: 'visible', collection: 'adapter', kind: 'feed', capabilities: {}, readiness: 'live',
          enabled: true, healthState: 'healthy', healthMarker: 'none'
        }]
      },
      {
        providerId: 'fred-rates-liquidity', displayName: 'FRED Rates & Liquidity', category: 'macro', credential: 'api-key', healthMarker: 'none',
        sources: [{
          sourceId: 'fred-rates-liquidity', providerId: 'fred-rates-liquidity', displayName: 'FRED Rates & Liquidity', agents: [], panels: ['dashboard'],
          visibility: 'visible', collection: 'adapter', kind: 'feed', capabilities: {}, readiness: 'live',
          enabled: false, healthState: 'healthy', healthMarker: 'none'
        }]
      }
    ]
  }],
  counts: { total: 2, enabled: 1, pending: 0, failed: 0 }
} as unknown as SettingsView

let root: Root | undefined

afterAll(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('带着目标源打开数据源屏', () => {
  it('选中的是目标源所属 provider，而不是列表第一个', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <ShellLanguageProvider language="zh-CN">
          <DashboardSourcesPanel pane="sources" initialSourceId="fred-rates-liquidity" />
        </ShellLanguageProvider>
      )
    })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    const selected = container.querySelector('.intelligence-provider-row.selected')
    expect(selected?.textContent).toContain('FRED')
    expect(container.querySelector('.intelligence-provider-row[aria-current="true"]')?.textContent).toContain('FRED')
  })
})
