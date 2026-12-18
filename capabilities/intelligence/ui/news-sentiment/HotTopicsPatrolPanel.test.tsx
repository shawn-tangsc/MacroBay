// @vitest-environment happy-dom
import { act, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  HotTopicsPatrolPanel,
  type HotTopicsDailySummary,
  type HotTopicsPatrolPanelProps,
  type HotTopicsPatrolRound
} from './HotTopicsPatrolPanel'
import { NewsSentimentUiProvider, type NewsSentimentUiRuntime } from './runtime'

const text: Record<string, string> = {
  tabSentiment: '舆情',
  tabPatrol: '热点巡榜',
  tabDaily: '每日综述',
  loading: '正在读取…',
  noChange: '这一轮榜单没有变化，没有叫申猴',
  changeTitle: '这一轮变化',
  newTopics: '新进榜',
  dropped: '掉榜',
  surges: '讨论数跃升',
  roundSummary: '{newTopics} {newCount} · {dropped} {droppedCount} · {surges} {surgeCount}',
  changeLine: '{newTopics}：{newCount} · {dropped}：{droppedCount} · {surges}：{surgeCount}',
  interpretationTitle: '申猴判读',
  noInterpretation: '这一轮没有判读',
  postWorthyTitle: '这一轮标出的值得发帖',
  postWorthyEmpty: '这一轮没有值得发帖的话题',
  postWorthyReason: '理由：{reason}',
  failurePrefix: '这一轮叫了申猴，但没读出判读结果：',
  degradedPrefix: '这一轮没判出来：',
  failureTimeout: '模型服务超时',
  failureBudget: '额度用尽',
  failureUnavailable: '模型服务不可用',
  failureModelOff: '本地模型未启用',
  failureEmpty: '返回为空',
  failureOther: '其他原因',
  dailyTodayTitle: '今天',
  dailySlotMissing: '这个时段还没有综述',
  dailyHistoryTitle: '更早的综述',
  agentCalled: '这一轮叫了申猴',
  agentNotCalled: '这一轮没叫申猴'
}

const HOT_TOPICS_BASE = 'pages.intelligence.portal.newsSentiment.hotTopics'
function resolveText(key: string, params?: Readonly<Record<string, string | number>>): string {
  if (!key.startsWith(`${HOT_TOPICS_BASE}.`)) return ''
  const template = text[key.slice(HOT_TOPICS_BASE.length + 1)]
  if (template === undefined) return ''
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/gu, (match, name: string) => params[name] === undefined ? match : String(params[name]))
}
const runtime: NewsSentimentUiRuntime = {
  text: resolveText,
  sentimentClient: {
    query: async () => ({ state: 'unavailable', asOf: '', generatedAt: '', window: 'all', items: [], caveats: [] }),
    getItem: async () => undefined,
    getPatrol: async () => ({ rounds: [], dailySummaries: [] }),
    getSettings: async () => ({ settings: { modelScoringEnabled: false, providerId: '', modelId: '', updatedAt: '' }, resolution: { source: 'unavailable' } }),
    saveSettings: async () => ({ settings: { modelScoringEnabled: false, providerId: '', modelId: '', updatedAt: '' }, resolution: { source: 'unavailable' } }),
    rescore: async () => ({ queued: true }),
    rebuild: async () => ({ queued: true })
  },
  interpretationClient: {
    read: async (itemId) => ({ state: 'unreadable', itemId }),
    request: async (itemId) => ({ state: 'unreachable', itemId }),
    readSummary: async () => undefined
  },
  interpretationCopy: () => ({ sentenceKey: '', action: null })
}

const formatTime = (iso: string): string => `FMT:${iso}`
const formatRoundTime = (iso: string): string => `ROUND:${iso}`
const TODAY = '2026-12-10'
let root: Root | undefined
let container: HTMLDivElement | undefined

function mount(element: ReactElement): void {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(element))
}

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
})

function visible(): string {
  return container?.textContent ?? ''
}

function clickTab(index: number): void {
  const tab = container?.querySelectorAll('[role="tab"]')[index]
  if (tab === undefined) throw new Error(`tab not found: ${index}`)
  act(() => { (tab as HTMLElement).click() })
}

type PatrolTab = 'sentiment' | 'patrol' | 'daily'

/** 视图取值由宿主持有（抽屉要用它决定四维筛选渲不渲染），测试这边也照宿主的做法包一层。 */
function StatefulPanel(props: Omit<HotTopicsPatrolPanelProps, 'value' | 'onChange'> & { initialTab?: PatrolTab }): ReactElement {
  const { initialTab, ...rest } = props
  const [tab, setTab] = useState<PatrolTab>(initialTab ?? 'sentiment')
  return <NewsSentimentUiProvider runtime={runtime}><HotTopicsPatrolPanel {...rest} onChange={setTab} value={tab} /></NewsSentimentUiProvider>
}

function panel(
  rounds: readonly HotTopicsPatrolRound[],
  summaries: readonly HotTopicsDailySummary[] = [],
  initialTab: PatrolTab = 'patrol'
): ReactElement {
  return (
    <StatefulPanel
      sentiment={<p>SENTIMENT</p>}
      rounds={rounds}
      summaries={summaries}
      loading={false}
      failed={false}
      onRetry={vi.fn()}
      formatTime={formatTime}
      formatRoundTime={formatRoundTime}
      todayDayKey={TODAY}
      initialTab={initialTab}
    />
  )
}

const changeRound: HotTopicsPatrolRound = {
  at: '2026-12-10T02:00:00.000Z',
  change: { newTopics: ['a'], dropped: ['https://x/d'], surges: ['b'] },
  agentCalled: true,
  interpretation: '#话题 · url\n\n在争什么：大家在争。',
  postWorthySnapshot: [{ slug: 'a', topicTag: '#A', reason: '资金流方向明确', importance: 4, marketImpact: true, rising: true }]
}

const noChangeRound: HotTopicsPatrolRound = {
  at: '2026-12-10T01:30:00.000Z',
  change: { newTopics: [], dropped: [], surges: [] },
  agentCalled: false,
  postWorthySnapshot: []
}

const failedRound: HotTopicsPatrolRound = {
  at: '2026-12-10T02:30:00.000Z',
  change: { newTopics: ['a'], dropped: [], surges: [] },
  agentCalled: true,
  postWorthySnapshot: [{ slug: 'a', topicTag: '#A' }],
  failureCode: 'model-timeout'
}

const yesterdayRound: HotTopicsPatrolRound = {
  at: '2026-12-09T14:00:00.000Z',
  change: { newTopics: ['a'], dropped: [], surges: [] },
  agentCalled: true,
  interpretation: '昨天那一轮。',
  postWorthySnapshot: []
}

describe('热点巡榜面板', () => {
  it('没有巡榜记录：空态走平台 StateView，不再声称「今天还没跑过」', () => {
    mount(panel([]))
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view--empty')).not.toBeNull()
    expect(visible()).not.toContain('今天还没有跑过')
  })

  it('昨天有记录、今天没跑：仍然列出轮次，空态不出现（两者能区分）', () => {
    mount(panel([yesterdayRound]))
    // 非活动页签（每日综述）也有空态，但它是 hidden 的；要断言的是当前巡榜这块可见区。
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view--empty')).toBeNull()
    expect(visible()).toContain('昨天那一轮。')
  })

  it('有变化轮次：变化计数、判读正文、按轮次快照的值得发帖与理由', () => {
    mount(panel([changeRound]))
    expect(visible()).toContain('这一轮变化')
    expect(visible()).toContain('新进榜：1 · 掉榜：1 · 讨论数跃升：1')
    expect(visible()).toContain('在争什么：大家在争')
    expect(visible()).toContain('#A')
    expect(visible()).toContain('理由：资金流方向明确')
    expect(visible()).toContain('这一轮叫了申猴')
  })

  it('跑了没变化：说清没叫申猴，不给判读段', () => {
    mount(panel([noChangeRound]))
    expect(visible()).toContain('这一轮榜单没有变化，没有叫申猴')
    expect(visible()).toContain('这一轮没叫申猴')
    expect(visible()).not.toContain('申猴判读')
  })

  it('本地分类模型不可用：说「这一轮没判出来」，不说「没有变化」，码不上屏', () => {
    const degraded: HotTopicsPatrolRound = {
      at: '2026-12-10T02:15:00.000Z',
      change: { newTopics: [], dropped: [], surges: [] },
      agentCalled: false,
      postWorthySnapshot: [],
      failureCode: 'model-unavailable'
    }
    mount(panel([degraded]))
    expect(visible()).toContain('这一轮没判出来：模型服务不可用')
    expect(visible()).not.toContain('这一轮榜单没有变化')
    expect(visible()).not.toContain('model-unavailable')
  })

  it('本地模型被关掉：原因说成「未启用」，与「服务不可用」分开', () => {
    const off: HotTopicsPatrolRound = {
      at: '2026-12-10T02:15:00.000Z',
      change: { newTopics: [], dropped: [], surges: [] },
      agentCalled: false,
      postWorthySnapshot: [],
      failureCode: 'model-off'
    }
    mount(panel([off]))
    expect(visible()).toContain('这一轮没判出来：本地模型未启用')
    expect(visible()).not.toContain('model-off')
  })

  it('叫了申猴但没读出：失败码翻成人话，码不上屏', () => {
    mount(panel([failedRound]))
    expect(visible()).toContain('这一轮叫了申猴，但没读出判读结果：模型服务超时')
    expect(visible()).not.toContain('model-timeout')
  })

  it('每日综述：今天三格（缺格写明）+ 更早的历史，历史行印格式化时刻而不是存储键', () => {
    const summaries: HotTopicsDailySummary[] = [
      { slotKey: '2026-12-10T08:00', summary: '今天热点集中在资金流。', createdAt: '2026-12-10T00:05:00.000Z' },
      { slotKey: '2026-12-09T18:00', summary: '昨天傍晚热点。', createdAt: '2026-12-09T10:05:00.000Z' }
    ]
    mount(panel([], summaries, 'daily'))
    expect(visible()).toContain('今天')
    expect(visible()).toContain('08:00')
    expect(visible()).toContain('今天热点集中在资金流。')
    expect((visible().match(/这个时段还没有综述/g) ?? [])).toHaveLength(2)
    expect(visible()).toContain('更早的综述')
    expect(visible()).toContain('昨天傍晚热点。')
    expect(visible()).toContain('FMT:2026-12-09T10:05:00.000Z')
    expect(visible()).not.toContain('2026-12-09T18:00')
    expect(visible()).not.toContain('2026-12-10T08:00')
  })

  it('每日综述一条都没有：空态走平台 StateView', () => {
    mount(panel([], [], 'daily'))
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view--empty')).not.toBeNull()
  })

  it('默认停舆情；切到热点巡榜才显示巡榜内容', () => {
    mount(panel([], [], 'sentiment'))
    expect(visible()).toContain('SENTIMENT')
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view--empty')).toBeNull()
    clickTab(1)
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view--empty')).not.toBeNull()
  })

  it('巡榜读失败：错误态只出现在巡榜页签里，舆情那块内容不被替换', () => {
    mount(
      <StatefulPanel
        failed
        formatTime={formatTime}
        formatRoundTime={formatRoundTime}
        loading={false}
        onRetry={vi.fn()}
        rounds={[]}
        sentiment={<p>SENTIMENT</p>}
        summaries={[]}
        todayDayKey={TODAY}
      />
    )
    expect(visible()).toContain('SENTIMENT')
    // 非活动页签保持挂载（`hidden`），所以要看的是**当前可见那块**：舆情页签里不许有错误态。
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view')).toBeNull()
    clickTab(1)
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view')).not.toBeNull()
  })
})
