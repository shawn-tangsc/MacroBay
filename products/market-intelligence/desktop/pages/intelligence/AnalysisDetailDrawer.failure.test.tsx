// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { AnalysisDetailDrawer } from './AnalysisDetailDrawer'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'

/**
 * 失败详情整条链（用户 2026-11-30）：点开一条失败行 → 抽屉里说清「为什么」，并给出会话与原始输出。
 *
 * 这一条用例走的是**真客户端 + 真校验器**（只把 IPC 换掉）：`failureDetailCode` 在投影、白名单、
 * 读取端三处任何一处漏登记，这里都会红成「详情读不到」——正是 2026-11-28 那个事故的形状。
 */
const at = '2026-11-30T01:00:00.000Z'
const timelineText = productText['zh-CN'].pages.intelligence.portal.analysisTimeline
const workspaceText = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace
/** 与布局同一拼法：抽屉文案是时间轴那份 + 工作区那份。 */
const text = { ...timelineText, ...workspaceText }

const failedEntry = {
  id: 'run:mi-ar-fail', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-fail', kind: 'analysis' as const,
  status: 'failed' as const, occurredAt: at, summaryRef: null, safeTitle: '', safeExcerpt: null,
  direction: null, version: 1, runKey: 'mi-ar-fail', failureCode: 'analysis-invalid-output-schema',
  triggerStatus: null, groupType: 'macro' as const, groupSubject: null
}

const failedRun = {
  id: 'mi-ar-fail', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'failed',
  failureCode: 'analysis-invalid-output-schema', failureDetailCode: 'shape:knownFacts',
  queuedAt: at, startedAt: at, completedAt: at, asOf: at, dataCutoff: at, evidenceCount: 3, change: null
}

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function renderDrawer(entry: typeof failedEntry | typeof publishedEntry, invoke: ReturnType<typeof vi.fn>): Promise<HTMLElement> {
  // 只换 `platform`（与时间轴页用例同一手法）：整窗替身会把 happy-dom 的事件与样式注入一起弄坏。
  vi.stubGlobal('platform', { products: { invoke } })
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  function Harness(): React.ReactElement {
    const timeline = useMarketAnalysisTimeline({ text: timelineText })
    return createElement(AnalysisDetailDrawer, {
      text, workspaceText, timeline, openEntry: entry, onOpenChange: () => undefined
    })
  }
  await act(async () => root?.render(createElement(Harness)))
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
  return container
}

const publishedEntry = {
  ...failedEntry,
  id: 'run:mi-ar-ok', analysisRunId: 'mi-ar-ok', status: 'published' as const, summaryRef: 'mi-as-ok',
  failureCode: null, safeTitle: '市场分析已生成', safeExcerpt: '偏空。', runKey: 'mi-ar-ok'
}

describe('AnalysisDetailDrawer 的失败详情', () => {
  it('reads a failed run through the real client and names the reason', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return failedRun
      if (method === 'marketAnalysis.getAnalysisRunSession') return { sessionId: 'session-1' }
      if (method === 'marketAnalysis.getAnalysisRunIo') return { calls: [] }
      return undefined
    })
    const container = await renderDrawer(failedEntry, invoke)
    expect(container.textContent).toContain('事实引用')
    expect(container.textContent).toContain('factId')
    expect(container.textContent).toContain('打开这次会话')
    expect(container.textContent).toContain('模型原始输出')
  })

  it('gives the published row the same session entry', async () => {
    const summary = {
      id: 'mi-as-ok', schemaVersion: 1, analysisKind: 'market', analysisRunId: 'mi-ar-ok', eventGroupId: 'mi-eg-1', version: 1,
      conclusion: { direction: 'bearish', summary: '偏空。', change: '净流出。', causalChain: '流出 → 承压。', conditions: [], macro: null, evidenceStrength: null, dataGaps: [] },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [], createdAt: at
    }
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return { ...failedRun, id: 'mi-ar-ok', status: 'succeeded', failureCode: null, failureDetailCode: undefined }
      if (method === 'marketAnalysis.getSummary') return summary
      if (method === 'marketAnalysis.listPredictions') return []
      if (method === 'marketAnalysis.getAnalysisRunSession') return { sessionId: 'session-1' }
      return undefined
    })
    const container = await renderDrawer(publishedEntry, invoke)
    expect(container.textContent).toContain('打开这次会话')
    expect(container.textContent).not.toContain('这次为什么失败')
  })
})
