// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { intelligenceSourcesText } from '../i18n/intelligenceSources'
import { ProviderDetail, type ProviderDetailLabels } from '../ui/ProviderDetail'
import { SourcesUiProvider } from '../ui/SourcesUiContext'
import { intelligenceSourcesClient } from '../ui/read/intelligenceSourcesClient'
import { setSourceEnabled } from '../ui/read/intelligenceSourceToggle'
import { syncRunClient } from '../ui/read/syncRunClient'
import type { ProviderView, SourceView, SourcesUiSiteRuntime } from '../contracts/sourcesUiPorts'
import type { IntelligenceSourceProfile } from '../schema/intelligenceSource'
import { SOURCE_ROWS } from './menus/sources'
import { DATA_SOURCES_SOURCE_ROWS, SOURCE_ROW_TEMPLATES, visibleSourceRows } from './sourceSettingRows'
import { isNetworkConnectionFailure, testSourceConnection } from '../ui/read/sourceConnectionTest'

/**
 * C2 · 来源屏：菜单 1 的三行**由声明决定**（值、可见性、行键），行长什么样住在 `SourceRows`。
 *
 * 三条判据（Chief 2026-11-10 改动后）：
 * ① 行的存在与顺序由 `SOURCE_ROWS` 决定；
 * ② 行的值与可见性读声明（`read.select` / `visibleWhen`）；
 * ③ 写入仍走宿主那一条，页面里没有按 key 手写的 if、也没有字面量键。
 *
 * 这套用例是**双向**的：声明里对这份视图成立的行必须在 DOM 上（少画会红），
 * 画出来的每个键也必须是真的菜单 1 声明且只给设置页（多画会红）。
 */
const settingsText = intelligenceSourcesText['zh-CN']

let root: Root | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
  Reflect.deleteProperty(window, 'platform')
})

const TEST_RUNTIME: SourcesUiSiteRuntime = Object.freeze({
  resolveText: (key: string) => key,
  clients: { intelligenceSources: intelligenceSourcesClient, syncRun: syncRunClient },
  sourceControl: {
    setSourceEnabled,
    testSourceConnection,
    isNetworkConnectionFailure
  },
  calendar: { feedOf: () => undefined },
  market: { dashboardTabModules: [] },
  sourceRows: DATA_SOURCES_SOURCE_ROWS,
  navigation: { openProxySettings: () => undefined },
  components: {}
})

function renderWithSourcesUi(target: Root | null, element: ReactElement): void {
  if (target === null) return
  target.render(<SourcesUiProvider runtime={TEST_RUNTIME}>{element}</SourcesUiProvider>)
}

function labels(): ProviderDetailLabels {
  return {
    sourceNames: {}, providerNames: {}, panelNames: settingsText.panelNames, badges: settingsText.sourceBadges,
    status: settingsText.status, toggleSource: settingsText.toggleSource,
    credentials: settingsText.credentialsRequired, website: settingsText.website, signup: settingsText.signup,
    testConnection: settingsText.testConnection, jobRegistered: settingsText.jobRegistered,
    jobNotRegistered: settingsText.jobNotRegistered, connectionSucceeded: settingsText.connectionSucceeded,
    connectionFailed: settingsText.connectionFailed, connectionUnsupported: settingsText.connectionUnsupported,
    apiKey: settingsText.apiKey, unavailableReasonCode: settingsText.unavailableReasonCode,
    unavailableReasonCodeAria: settingsText.unavailableReasonCodeAria,
    automaticSyncStopped: settingsText.automaticSyncStopped, lastSuccessfulSync: settingsText.lastSuccessfulSync,
    health: settingsText.health
  }
}

function source(overrides: Partial<SourceView>): SourceView {
  return {
    sourceId: 's1', providerId: 'p1', displayName: 'S1', agents: ['crypto'], panels: ['dashboard'],
    visibility: 'visible', collection: 'adapter', kind: 'feed', capabilities: { runNow: 'adapter', testConnection: true },
    readiness: 'live', enabled: true, healthState: 'healthy', healthMarker: 'none',
    ...overrides
  }
}

function provider(): ProviderView {
  return {
    providerId: 'p1', displayName: 'P1', category: 'macro', credential: 'none', healthMarker: 'none',
    sources: [
      source({ sourceId: 's1', displayName: 'S1' }),
      // 待接入的源：启用开关仍要画（禁用），否则「为什么这一条没有」只能是悬案。
      source({ sourceId: 's2', displayName: 'S2', visibility: 'pending' })
    ]
  }
}

const profileOf = (sourceId: string, collectionPreset: IntelligenceSourceProfile['collectionPreset']): IntelligenceSourceProfile => ({
  profileId: `${sourceId}-profile`,
  sourceId,
  enabled: true,
  collectionPreset,
  scopePolicy: 'all',
  rawArchiveEnabled: true,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: true,
  updatedAt: '2026-01-01T00:00:00.000Z'
})

/** 页面把它交给两行策略行的同一份 profile（值从声明读，但视图必须给到）。 */
const PROFILES: Readonly<Record<string, IntelligenceSourceProfile>> = {
  s1: profileOf('s1', 'balanced'),
  s2: profileOf('s2', 'manual')
}

function policy(): NonNullable<Parameters<typeof ProviderDetail>[0]['policy']> {
  return {
    onChange: () => undefined,
    profiles: PROFILES,
    labels: {
      title: 'p', collectionPreset: 'c', manualPresetNote: 'm',
      presets: { manual: '手动', balanced: '均衡', frequent: '频繁' }
    }
  }
}

/** 一个源的完整视图：三行各自的 `read.select` / `visibleWhen` 都从这一份里取。 */
function viewOf(entry: SourceView): unknown {
  return {
    ...entry,
    displayName: entry.displayName,
    profile: PROFILES[entry.sourceId]
  }
}

async function mount(
  enabledWrite: (source: Readonly<{ sourceId: string; kind: string }>, enabled: boolean) => Promise<boolean> = async () => true
): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    renderWithSourcesUi(root, <ProviderDetail
      labels={labels()}
      onToggleSource={enabledWrite}
      policy={policy()}
      provider={provider()}
      showSourceDetails
      surface="settings"
    />)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return container
}

function renderedKeys(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-setting-key]')]
    .map((node) => node.getAttribute('data-setting-key') ?? '')
}

describe('the source screen renders menu 1 from the declarations (C2)', () => {
  it('renders the declared rows, in declaration order, and hides what visibleWhen hides', async () => {
    const container = await mount()
    // 详细页只剩「启用」一行：采集预设与「纳入情绪分析」都已按用户 2026-11-12 挪到
    // 「采集与数据」每个源项下面（接管方见 `BusinessSettingsView.preset.test.tsx`）。
    const expected = provider().sources.flatMap((entry) => visibleSourceRows(viewOf(entry))
      .filter((row) => row.template === SOURCE_ROW_TEMPLATES.enabled)
      .map((row) => row.template.replace('<sourceId>', entry.sourceId)))

    // ① 顺序取自声明（先启用、再预设、再情绪），不是页面自己排的；② 不可见的行不出现。
    expect(renderedKeys(container)).toEqual(expected)
  })

  it('renders nothing that is not a menu 1 declaration for the settings surface', async () => {
    const container = await mount()
    const sourceIds = provider().sources.map((entry) => entry.sourceId)
    // 反查走 DOM 上的 `data-setting-template`，**不按实例键的字符串形状反推**（把 `@xxx` 换回
    // `<sourceId>` 那种写法）：实例 id 里出现 `@`、或模板换了占位符，按形状反推会静默错成
    // 「多一条 / 少一条」，这正是 `#history:` 那次事故的形状。模板由声明原样写到 DOM，守卫只做等值。
    const rows = [...container.querySelectorAll('[data-setting-key]')].map((node) => ({
      key: node.getAttribute('data-setting-key') ?? '',
      template: node.getAttribute('data-setting-template')
    }))
    expect(rows.length).toBeGreaterThan(0)
    for (const { key, template } of rows) {
      expect(template).toBeTruthy()
      const declared = SOURCE_ROWS.find((row) => row.key === template)
      expect({ template, surfaces: declared?.surfaces }).toEqual({ template, surfaces: ['settings'] })
      // 实例键 = 模板展开这一行的源 id，恰好一个源对得上（模板里的 `<sourceId>` 只由页面实例决定）。
      const matches = sourceIds.filter((sourceId) => key === template?.replace('<sourceId>', sourceId))
      expect({ key, matches }).toEqual({ key, matches: [matches[0]] })
    }
  })

  it('carries the template on every keyed row, so the guard never guesses the instance shape', async () => {
    // 守卫的**输入**：模板属性必须由声明原样写下来。缺了它，上面那条反查就只能回到「按字符串
    // 形状反推」；手拼一个模板则会让反查认到一条不存在的声明。三种行都在，缺一种这里就少一个值。
    const container = await mount()
    const templates = new Set(
      [...container.querySelectorAll('[data-setting-key]')]
        .map((node) => node.getAttribute('data-setting-template'))
    )
    // 详情只剩启用行；预设与纳入情绪都由「采集与数据」每源第二行接管
    // （同一模板，见 `BusinessSettingsView.preset.test.tsx`）。
    expect([...templates].sort()).toEqual(['setting:sources.enabled@<sourceId>'])
  })

  it('keeps every key literal out of the screen files (no hand-written per-key ifs)', () => {
    for (const file of ['ProviderDetail.tsx', 'SourceRows.tsx']) {
      const source = readFileSync(join(process.cwd(), 'capabilities/data-sources/ui', file), 'utf8')
      expect(source).not.toContain('setting:sources.')
    }
  })

  it('keeps the capability rows free of controls: only the header group switch writes', async () => {
    // 用户 2026-11-12：编辑入口是「数据源」页头那颗组开关（写源自己的 `enabled`）；
    // 能力行行尾是**文字状态**，不是开关——点不动的东西一颗都不留（假控件比没有更坏）。
    const invoke = vi.fn(async (_productId: string, _method: string) => undefined)
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    const write = vi.fn(async (_source: Readonly<{ sourceId: string; kind: string }>, _enabled: boolean) => true)
    const container = await mount(write)

    // 能力行的 `setting:sources.enabled@…`：零控件、零写。
    expect(container.querySelectorAll('[data-setting-key^="setting:sources.enabled"] [role="switch"]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-setting-key^="setting:sources.enabled"] button')).toHaveLength(0)
    for (const row of container.querySelectorAll('[data-setting-key^="setting:sources.enabled"]')) {
      expect(row.querySelector('.source-provider-detail__row-state')?.textContent).not.toBe('')
    }
    expect(write).not.toHaveBeenCalled()

    // 页头组开关可编辑：点一次只写可操作项（s2 待接入不参与）。
    const header = container.querySelector<HTMLButtonElement>('.source-provider-detail__group-toggle button[role="switch"]')
    expect(header?.disabled).toBe(false)
    await act(async () => { header?.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(write).toHaveBeenCalledTimes(1)
    expect(write.mock.calls[0]?.[0]).toMatchObject({ sourceId: 's1' })
    expect(write.mock.calls[0]?.[1]).toBe(false)
    expect(invoke.mock.calls.some(([, method]) => method === 'intelligenceSources.setEnabled')).toBe(false)
  })
})
