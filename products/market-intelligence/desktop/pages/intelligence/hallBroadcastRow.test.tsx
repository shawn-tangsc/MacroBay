// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import type { MarketAnalysisBroadcastEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { analysisPosterBadgeNameOf, analysisPosterBadgeForRun } from './analysisPosterBadges'
import { activateOf, broadcastMonthOf, hallRowExcerptOf, rowOpenLabelOf, runBadgeOf } from './hallBriefingRow'
import { broadcastEntryOf, mergeHallEntries } from './hallBriefingMerge'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 日历播报那一行（用户 2026-12-04 20:36：手机收到两条丑牛播报，殿上一条都没有）。
 *
 * 四条反向都在这里：徽记不是 🐂 丑牛即红；造一条记录殿上没有这一行即红；
 * 点它不跳日历即红；读不到被画成「没有播报」即红（读口层那条在 IPC 用例里）。
 */
const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const resolveText = (key: string): string => {
  let node: unknown = productText['zh-CN']
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part]
  return typeof node === 'string' ? node : ''
}

const broadcast = (overrides: Partial<MarketAnalysisBroadcastEntry> = {}): MarketAnalysisBroadcastEntry => ({
  id: 'broadcast:2026-12-04T13:30:00.000Z:manual', kind: 'broadcast', status: 'published',
  occurredAt: '2026-12-04T12:33:00.000Z', eventGroupId: null, analysisRunId: null, summaryRef: null,
  safeTitle: 'manual', safeExcerpt: '12/04 21:30 发布 · 还有 57 分钟', version: 1,
  runKey: 'broadcast:2026-12-04T13:30:00.000Z:manual', category: 'calendarBroadcast',
  broadcastRef: { scheduledAt: '2026-12-04T13:30:00.000Z', triggerMode: 'manual', tier: 'manual', itemCount: 12 },
  ...overrides
})

let root: Root | undefined

async function flushReads(): Promise<void> {
  // 页面读一次要过几层 promise（两道栏的合并各多一拍），固定等几拍再断言，不靠 sleep。
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('日历播报行（数据与判断）', () => {
  /**
   * 2026-12-06 真机：丑牛那行明明是播报，左边却是**虚线空圈**（判不出来那档）、
   * 名字却已经写着「丑牛 · 日历播报」——名与脸自相矛盾。
   * 根因：`broadcastEntryOf` 只带 triggerKey、没有 moduleId 这一列（undefined），
   * 而徽记判据只把显式 `null` 当「没有模块归属」，undefined 掉进 unknown 那支。
   */
  it('resolves the ox badge from the real broadcast row, which carries no moduleId column', () => {
    const row = broadcastEntryOf(broadcast())
    expect('moduleId' in row).toBe(false)
    const badge = runBadgeOf(row)
    expect(badge?.key).toBe('calendarBroadcast')
    // 实心方框 + 丑牛，不是虚线圈。
    expect(badge?.badge.shape).toBe('square')
    expect(badge?.badge.emoji).toBe('🐂')
  })

  it('takes its badge from the one table, so the row reads 🐂 丑牛 · 日历播报', () => {
    const row = broadcastEntryOf(broadcast())
    const badge = analysisPosterBadgeForRun({ moduleId: null, triggerKey: row.triggerKey })
    expect(badge?.badge.emoji).toBe('🐂')
    expect(badge?.key).toBe('calendarBroadcast')
    const name = analysisPosterBadgeNameOf(badge, resolveText)
    expect(name).toContain('丑牛')
    expect(name).toContain('日历播报')
  })

  it('merges one recorded broadcast into the hall, and opens that month of the calendar', () => {
    const entry = { id: 'run:1', occurredAt: '2026-12-04T13:00:00.000Z', status: 'published' } as never
    expect(mergeHallEntries([entry], undefined, [broadcast()]).map(row => row.id))
      .toEqual(['run:1', 'broadcast:2026-12-04T13:30:00.000Z:manual'])
    // 播报行没有组、没有运行：点它绝不能落到分析详情。
    const row = broadcastEntryOf(broadcast())
    expect(row.analysisRunId).toBeNull()
    const opened: string[] = []
    const selected: unknown[] = []
    activateOf(row, { onOpenCalendar: (month) => opened.push(month), onSelect: (entry) => selected.push(entry), select: () => selected.push('select'), timeZone: 'Asia/Shanghai' })?.()
    // 21:30（东八区）那一场 → 2026-12 那个月，不是今天、也不是 UTC 的月份。
    expect(opened).toEqual(['2026-12'])
    expect(selected).toEqual([])
    expect(broadcastMonthOf(row, 'Asia/Shanghai')).toBe('2026-12')
    // 发布时刻读不出来：不给月份，也就不会拿一个瞎猜的月份去开日历。
    expect(broadcastMonthOf({ ...row, broadcastRef: { ...row.broadcastRef!, scheduledAt: 'not-a-time' } }, 'Asia/Shanghai')).toBeUndefined()
  })

  it('shows the broadcast’s own summary, and names the row for a screen reader', () => {
    const row = broadcastEntryOf(broadcast())
    expect(hallRowExcerptOf(row)).toBe('12/04 21:30 发布 · 还有 57 分钟')
    expect(hallRowExcerptOf(broadcastEntryOf(broadcast({ safeExcerpt: '   ' })))).toBeUndefined()
    const label = rowOpenLabelOf(row, resolveText, '2026-12-04 21:30 GMT+8')
    expect(label).toContain('日历播报')
    expect(label).toContain('2026-12-04 21:30 GMT+8')
  })
})

describe('日历播报行（组件里）', () => {
  it('draws the row and opens the calendar from the whole row', async () => {
    vi.stubGlobal('platform', {
      products: {
        invoke: vi.fn(async (_product: string, method: string) => {
          if (method === 'marketAnalysis.listTimeline') {
            return { schemaVersion: 1, nextCursor: null, items: [], broadcasts: [broadcast()] }
          }
          if (method === 'marketAnalysis.getLatestAttempt') return null
          return { itemId: 'item-1', queued: true }
        })
      }
    })
    const opened: string[] = []
    const selected: unknown[] = []
    function Hall(): React.ReactElement {
      const timeline = useMarketAnalysisTimeline({ text, onSelect: (entry) => selected.push(entry) as never })
      return createElement(MarketAnalysisTimeline, { text, timeline, onOpenCalendar: (month) => opened.push(month) })
    }
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ShellTimeZoneProvider, { timeZone: 'Asia/Shanghai', children: createElement(Hall) })))
    await flushReads()

    // 一条记录 → 殿上必须有这一行：徽记、干支名、摘要都在。
    expect(container.textContent).toContain('丑牛')
    // 脸：丑牛那张图（不是虚线圈空框）。判据落在 DOM 上，不只看数据。
    const badge = container.querySelector('.mi-analysis-timeline__badge')!
    expect(badge.getAttribute('data-shape')).toBe('square')
    expect(badge.querySelector('img')!.getAttribute('src')).toBe(analysisZodiacBadgeImageOf('calendarBroadcast'))
    expect(container.textContent).toContain('日历播报')
    expect(container.textContent).toContain('12/04 21:30 发布 · 还有 57 分钟')
    const row = [...container.querySelectorAll('button')].find(button => (button.textContent ?? '').includes('日历播报'))
    expect(row).toBeDefined()
    await act(async () => row?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    // 点它去日历看那一场，不落到分析详情。
    expect(opened).toEqual(['2026-12'])
    expect(selected.filter(Boolean)).toEqual([])
  })
})