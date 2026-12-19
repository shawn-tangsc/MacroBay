// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JobScheduleView } from '@platform/jobs'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type {
  IntelligenceSourceProfile, SafeIntelligenceSourceDetailView, SettingsView
} from '@capabilities/data-sources'

import { FearGreedSourcesSettings } from './FearGreedSourcesSettings'
import type { FearGreedSettingsPort } from './fearGreedSettingsClient'

const t = (key: string): string => {
  const tables = {
    modTitle: '恐惧与防跌溢价',
    index: '恐惧与贪婪',
    skew: '期权偏斜',
    indexName: '恐惧与贪婪指数',
    skewName: 'Deribit 期权',
    frequent: '高频'
  }
  return tables[key as keyof typeof tables] ?? key
}

function profileOf(sourceId: string, collectionPreset: IntelligenceSourceProfile['collectionPreset']): IntelligenceSourceProfile {
  return {
    profileId: `profile-${sourceId}`,
    sourceId,
    enabled: true,
    collectionPreset,
    scopePolicy: 'all',
    rawArchiveEnabled: false,
    retentionMode: 'balanced',
    autoReplayAfterParserUpgrade: false,
    updatedAt: '2026-12-19T00:00:00.000Z'
  } as IntelligenceSourceProfile
}

function viewOf(deribitEnabled = true): SettingsView {
  const source = (sourceId: string, enabled: boolean, extra: Record<string, unknown> = {}): unknown => ({
    sourceId,
    providerId: sourceId === 'alternative-fear-greed' ? 'alternative-me' : 'deribit',
    displayName: sourceId,
    agents: [],
    panels: [],
    visibility: 'visible',
    collection: 'polling',
    kind: 'metric',
    capabilities: {},
    readiness: 'live',
    enabled,
    healthState: 'healthy',
    healthMarker: 'none',
    ...extra
  })
  return {
    groups: [{
      category: 'mainstream-news',
      providers: [
        {
          providerId: 'alternative-me', displayName: 'Alternative.me', category: 'mainstream-news',
          credential: 'none', sources: [source('alternative-fear-greed', true)]
        },
        {
          providerId: 'deribit', displayName: 'Deribit', category: 'exchange-announcement',
          credential: 'none', sources: [source('deribit-options', deribitEnabled, { collectionOwner: 'product' })]
        }
      ]
    }],
    counts: { total: 2, enabled: deribitEnabled ? 2 : 1, pending: 0, failed: 0 }
  } as unknown as SettingsView
}

function scheduleOf(sourceId: string): JobScheduleView {
  return {
    id: `demo.collect:${sourceId}`,
    title: { key: 'job.title' },
    owner: 'product',
    productId: 'demo',
    trigger: { kind: 'interval', intervalMs: 600_000 },
    registered: true,
    nextRunAt: '2026-12-19T09:00:00.000Z',
    lastRunAt: '2026-12-19T08:50:00.000Z',
    lastOutcome: 'success',
    lastRunStatus: 'completed',
    lastDurationMs: 120,
    lastErrorSummary: null
  } as unknown as JobScheduleView
}

function makePort(overrides: Partial<FearGreedSettingsPort> = {}): FearGreedSettingsPort {
  const profiles = [profileOf('alternative-fear-greed', 'balanced'), profileOf('deribit-options', 'manual')]
  return {
    readCellEnabled: vi.fn(async () => ({} as Record<string, boolean>)),
    writeCellEnabled: vi.fn(async () => undefined),
    writeCellSelection: vi.fn(async () => undefined),
    listProfiles: vi.fn(async () => profiles),
    getSettingsView: vi.fn(async () => viewOf()),
    saveProfile: vi.fn(async (input) => ({
      profile: { ...(profiles.find((p) => p.sourceId === input.sourceId) ?? profiles[0]!), ...input }
    } as unknown as SafeIntelligenceSourceDetailView)),
    listSchedules: vi.fn(async () => [scheduleOf('alternative-fear-greed'), scheduleOf('deribit-options')]),
    ...overrides
  }
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function render(port: FearGreedSettingsPort, extra: Partial<Parameters<typeof FearGreedSourcesSettings>[0]> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(FearGreedSourcesSettings, { client: port, ...extra })
      })
    }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return host
}

const flush = async (): Promise<void> => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

describe('fear-greed 源项设置（capabilities/sentiment/settings）', () => {
  it('renders the same two cells and source rows as the old fear-greed module card', async () => {
    const host = await render(makePort())
    const card = host.querySelector<HTMLElement>('[data-business-card="fear-greed"]')
    expect(card).not.toBeNull()
    expect(card!.querySelector('.business-card__title')?.textContent).toBe(t('modTitle'))
    const cellCards = [...card!.querySelectorAll<HTMLElement>('[data-business-cell-card]')]
    expect(cellCards.map((node) => node.getAttribute('data-business-cell-card'))).toEqual(['index', 'skew'])
    expect(cellCards.map((node) => node.querySelector('.business-cell__title')?.textContent))
      .toEqual([t('index'), t('skew')])
    expect(card!.querySelector('[data-business-row="alternative-fear-greed"]')?.textContent)
      .toContain(t('indexName'))
    expect(card!.querySelector('[data-business-row="deribit-options"]')?.textContent)
      .toContain(t('skewName'))
    expect(card!.querySelectorAll('[data-cell-id]')).toHaveLength(2)
    expect(card!.querySelectorAll('[data-preset-row]')).toHaveLength(2)
    // 产品自有作业的偏斜源走「内置频率」；恐惧与贪婪走可调预设（有 profile）。
    expect(card!.querySelector('[data-preset-row="deribit-options"]')?.hasAttribute('data-preset-builtin')).toBe(true)
    expect(card!.querySelector('[data-preset-row="alternative-fear-greed"]')).not.toBeNull()
  })

  it('toggles a cell and, when enabling, writes the selection with the same payload as the old screen', async () => {
    const port = makePort({
      readCellEnabled: vi.fn(async () => ({ 'fear-greed:index': false } as Record<string, boolean>))
    })
    const host = await render(port)
    await act(async () => {
      host.querySelector<HTMLElement>('[data-cell-id="fear-greed:index"] [role="switch"]')!.click()
    })
    await flush()
    expect(port.writeCellEnabled).toHaveBeenCalledWith('fear-greed:index', true)
    expect(port.writeCellSelection).toHaveBeenCalledWith('fear-greed:index', 'alternative-fear-greed')
    vi.mocked(port.writeCellEnabled).mockClear()
    vi.mocked(port.writeCellSelection).mockClear()
    await act(async () => {
      host.querySelector<HTMLElement>('[data-cell-id="fear-greed:skew"] [role="switch"]')!.click()
    })
    await flush()
    expect(port.writeCellEnabled).toHaveBeenCalledWith('fear-greed:skew', false)
    expect(port.writeCellSelection).not.toHaveBeenCalled()
  })

  it('writes the preset through the same saveProfile payload as the old screen', async () => {
    const port = makePort()
    const host = await render(port)
    const row = host.querySelector<HTMLElement>('[data-cell-id="fear-greed:index"] [data-preset-row="alternative-fear-greed"]')
    expect(row).not.toBeNull()
    const selector = row!.querySelector<HTMLElement>('.ant-select-selector')!
    await act(async () => { selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === t('frequent'))
    expect(option).toBeDefined()
    await act(async () => { option!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(port.saveProfile).toHaveBeenCalledWith({
      sourceId: 'alternative-fear-greed',
      collectionPreset: 'frequent',
      scopePolicy: 'all',
      rawArchiveEnabled: false,
      retentionMode: 'balanced',
      autoReplayAfterParserUpgrade: false,
      credentialRef: undefined
    })
  })

  it('disables the row when the source is off and opens its config on click', async () => {
    const port = makePort({ getSettingsView: vi.fn(async () => viewOf(false)) })
    const onOpenSourceConfig = vi.fn()
    const host = await render(port, { onOpenSourceConfig })
    const row = host.querySelector<HTMLElement>('[data-cell-id="fear-greed:skew"][data-source-disabled="true"]')
    expect(row).not.toBeNull()
    expect(row!.querySelector('[role="switch"]')?.getAttribute('aria-disabled')).toBe('true')
    expect(row!.querySelector('[data-preset-row]')).toBeNull()
    await act(async () => { row!.click() })
    expect(onOpenSourceConfig).toHaveBeenCalledWith('deribit-options')
  })

  it('shows a retry notice when a preset save fails and retries the same write', async () => {
    const saveProfile = vi.fn()
      .mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValue({ profile: profileOf('alternative-fear-greed', 'frequent') } as unknown as SafeIntelligenceSourceDetailView)
    const port = makePort({ saveProfile })
    const host = await render(port)
    const row = host.querySelector<HTMLElement>('[data-cell-id="fear-greed:index"] [data-preset-row="alternative-fear-greed"]')!
    await act(async () => { row.querySelector<HTMLElement>('.ant-select-selector')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === t('frequent'))
    await act(async () => { option!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(host.textContent).toContain('保存失败，请重试。')
    const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('重试'))
    await act(async () => { retry!.click() })
    await flush()
    expect(saveProfile).toHaveBeenCalledTimes(2)
  })
})
