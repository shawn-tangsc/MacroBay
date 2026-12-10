// @vitest-environment happy-dom
import { act, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  HotTopicsPatrolPanel,
  type HotTopicsDailySummary,
  type HotTopicsPatrolPanelProps,
  type HotTopicsPatrolRound,
  type HotTopicsText
} from './HotTopicsPatrolPanel'

const text: HotTopicsText = {
  tabSentiment: '舆情',
  tabPatrol: '热点巡榜',
  tabDaily: '每日综述',
  notRun: '今天还没有跑过巡榜',
  notRunHint: '每 30 分钟跑一轮',
  readFailed: '读取失败',
  loading: '正在读取…',
  noChange: '这一轮榜单没有变化，没有叫申猴',
  changeTitle: '这一轮变化',
  newTopics: '新进榜',
  dropped: '掉榜',
  surges: '讨论数跃升',
  countUnit: '条',
  interpretationTitle: '申猴判读',
  noInterpretation: '这一轮没有判读',
  postWorthyTitle: '这一轮标出的值得发帖',
  postWorthyEmpty: '这一轮没有值得发帖的话题',
  reason: '理由',
  failurePrefix: '这一轮叫了申猴，但没读出判读结果：',
  failureTimeout: '模型服务超时',
  failureBudget: '额度用尽',
  failureUnavailable: '模型服务不可用',
  failureEmpty: '返回为空',
  failureOther: '其他原因',
  dailyEmpty: '还没有综述',
  agentCalled: '这一轮叫了申猴',
  agentNotCalled: '这一轮没叫申猴'
}

const formatTime = (): string => '08:00'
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
  return <HotTopicsPatrolPanel {...rest} onChange={setTab} value={tab} />
}

function panel(rounds: readonly HotTopicsPatrolRound[], summaries: readonly HotTopicsDailySummary[] = [], initialTab: PatrolTab = 'patrol'): ReactElement {
  return (
    <StatefulPanel
      text={text}
      sentiment={<p>SENTIMENT</p>}
      rounds={rounds}
      summaries={summaries}
      loading={false}
      failed={false}
      onRetry={vi.fn()}
      formatTime={formatTime}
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

describe('热点巡榜面板', () => {
  it('今天还没跑过：单独空态，不说「没有变化」', () => {
    mount(panel([]))
    expect(visible()).toContain('今天还没有跑过巡榜')
    expect(visible()).toContain('每 30 分钟跑一轮')
    expect(visible()).not.toContain('这一轮榜单没有变化')
  })

  it('有变化轮次：变化计数、判读正文、按轮次快照的值得发帖与理由', () => {
    mount(panel([changeRound]))
    expect(visible()).toContain('这一轮变化')
    expect(visible()).toContain('新进榜')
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

  it('叫了申猴但没读出：失败码翻成人话，码不上屏', () => {
    mount(panel([failedRound]))
    expect(visible()).toContain('这一轮叫了申猴，但没读出判读结果：模型服务超时')
    expect(visible()).not.toContain('model-timeout')
  })

  it('每日综述：有内容列出来，没有就单独空态', () => {
    mount(panel([], [{ slotKey: '2026-12-10T08:00', summary: '今天热点集中在资金流。', createdAt: 'x' }], 'daily'))
    expect(visible()).toContain('今天热点集中在资金流。')
    act(() => root?.unmount())
    const second = document.createElement('div')
    document.body.append(second)
    const secondRoot = createRoot(second)
    act(() => secondRoot.render(panel([], [], 'daily')))
    expect(second.textContent).toContain('还没有综述')
    act(() => secondRoot.unmount())
    second.remove()
  })

  it('巡榜读失败：错误态只出现在巡榜页签里，舆情那块内容不被替换', () => {
    mount(
      <StatefulPanel
        failed
        formatTime={formatTime}
        loading={false}
        onRetry={vi.fn()}
        rounds={[]}
        sentiment={<p>SENTIMENT</p>}
        summaries={[]}
        text={text}
      />
    )
    expect(visible()).toContain('SENTIMENT')
    // 非活动页签保持挂载（`hidden`），所以要看的是**当前可见那块**：舆情页签里不许有错误态。
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view')).toBeNull()
    clickTab(1)
    expect(container?.querySelector('.tabs__panel:not([hidden]) .state-view')).not.toBeNull()
  })

  it('默认停舆情；切到热点巡榜才显示巡榜内容', () => {
    mount(panel([], [], 'sentiment'))
    expect(visible()).toContain('SENTIMENT')
    clickTab(1)
    expect(visible()).toContain('今天还没有跑过巡榜')
  })
})
