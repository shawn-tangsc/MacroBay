// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAgentView } = vi.hoisted(() => ({ mockGetAgentView: vi.fn() }))

vi.mock('@capabilities/data-sources/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capabilities/data-sources/ui')>()),
  intelligenceSourcesClient: {
    getAgentView: mockGetAgentView,
    getPanelView: vi.fn(async () => undefined)
  }
}))

/**
 * 一块崩了不许整页白（2026-12-04 真机白屏：`view.groups is not iterable` 把 <IntelligencePageBody>
 * 整棵卸载，读者只剩一个加载圈）。
 *
 * 这里让看板那一块在渲染期直接抛：边界接对了，标题与其它区域还在、崩溃块显示具名错误态；
 * 把边界去掉，整棵树一起抛，页面空白——这就是这条用例要钉的差别。
 */
vi.mock('./MarketAnalysisDashboardLayout', () => ({
  MarketAnalysisDashboardLayout: () => { throw new TypeError('boom: dashboard block crashed') }
}))

import { productText } from '../../shared/i18n/productText'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import IntelligencePage from './index'

const configuredView = {
  groups: [{
    groupId: 'spot-momentum',
    tier: 'required',
    sources: [{
      sourceId: 'coingecko-market', providerId: 'coingecko', displayName: 'CoinGecko',
      enabled: true, visibility: 'visible', readiness: 'live', panels: ['dashboard']
    }]
  }]
}

let root: Root | null = null

beforeEach(() => {
  mockGetAgentView.mockReset()
  mockGetAgentView.mockResolvedValue(configuredView)
  // 边界会把异常报进 console.error：这里收掉，免得用例输出被它刷满（断言不看日志）。
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function renderPage(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(
    <ShellLanguageProvider language="zh-CN">
      <IntelligencePage />
    </ShellLanguageProvider>
  ))
  return container
}

describe('intelligence page survives one block crashing', () => {
  it('keeps the page instead of a blank window, and shows an error state for that block', async () => {
    const container = await renderPage()
    // 页面还在：崩溃块被边界换成了错误态，而不是整棵卸载成空白。
    expect(container.textContent?.trim().length ?? 0).toBeGreaterThan(0)
    // 具名错误态（平台 StateView 的 error 面）出现。
    expect(container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(container.textContent).not.toContain(productText['zh-CN'].pages.intelligence.portal.agents.crypto.name)
    // 兜住它的是**块级**边界，不是最外层那一个：错误态里写着崩溃的范围，只有页面级时会是
    // `intelligence-page`。这就是「一块坏只换这一块」与「整页换成一个错误态」的分界。
    expect(container.textContent).toContain('intelligence-dashboard')
  })
})
