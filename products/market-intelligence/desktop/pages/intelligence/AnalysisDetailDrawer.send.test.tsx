// @vitest-environment happy-dom
/**
 * 「发送到频道」跟着**这一条**走（用户 2026-11-30：从时间轴那片挪进详情抽屉）。
 *
 * 三条判据：
 * 1. 有通道可用时，抽屉头部摆出动作；
 * 2. 一条通道都没有时不摆（空入口比没有更糟），抽屉本身照常可用；
 * 3. 读不到可用性时也不摆——「不知道能不能发」不是「能发」。
 *
 * 同时钉住「同一个面只有一个发送按钮」：时间轴抽屉那边有一条反向用例。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { AnalysisDetailDrawer } from './AnalysisDetailDrawer'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

const at = '2026-11-30T07:17:16.000Z'
const timelineText = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const workspaceText = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace
const text = { ...timelineText, ...workspaceText }

const entry = {
  id: 'run:mi-ar-send', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-send', kind: 'analysis' as const,
  status: 'published' as const, occurredAt: at, summaryRef: 'mi-as-send', safeTitle: '市场分析',
  safeExcerpt: '偏空。', direction: null, version: 1, runKey: 'mi-ar-send', failureCode: null,
  triggerStatus: null, groupType: 'macro' as const, groupSubject: null
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function renderDrawer(readiness: unknown): Promise<void> {
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (productId: string, method: string) => {
        if (productId !== 'market-intelligence') return undefined
        // 详情那一问给「还没读到」，只管发送可用性这一条。
        return method === 'intelligence.getAnalysisConclusionSendChannel' ? readiness : undefined
      })
    },
    productEvents: { subscribe: () => () => undefined }
  })
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const timeline = {
    details: {}, detailState: {}, ensureDetail: vi.fn(), regenerateConclusion: vi.fn(),
    state: { entries: [entry] }
  } as unknown as UseMarketAnalysisTimelineResult
  await act(async () => {
    root!.render(createElement(ShellTimeZoneProvider, null, createElement(AnalysisDetailDrawer, {
      text, workspaceText, timeline, openEntry: entry, onOpenChange: () => undefined
    })))
  })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

const sendButton = (): Element | null => document.body.querySelector('.mi-analysis-send__button')

describe('detail drawer offers send-to-channel', () => {
  it('offers the action when at least one channel is ready — several is a legal setup', async () => {
    await renderDrawer({ state: 'ready' })
    expect(sendButton()).not.toBeNull()
  })

  it('renders nothing when no channel is ready', async () => {
    await renderDrawer({ state: 'unavailable' })
    expect(sendButton()).toBeNull()
    // 抽屉本身照常可用：不摆按钮不等于这一屏打不开。
    expect(document.body.textContent).toContain(text.detail)
  })

  it('does not offer an action it could not check', async () => {
    await renderDrawer({ state: 'nonsense' })
    expect(sendButton()).toBeNull()
  })
})