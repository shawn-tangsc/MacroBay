// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ConfigProvider } from 'antd'

import { ToastHost } from '@platform/ui/components/toast'
import { WINDOW_ANTD_BUTTON_CONFIG } from '@platform/ui/theme/windowAntdTheme'

import type { PostRunSource } from '@capabilities/we-media/ui'
import type { WorkLogDetail, WorkLogListItem } from '@platform/agent-hall'
import { resolveProductTextKey } from '../../../../shared/i18n/productTextKey'
import { buildPostRunDetail, PostRunDetailBody, postRunDemoState } from '@capabilities/we-media/ui'

/**
 * 发稿单抽屉内容的判据（2026-12-12）：
 * - 数据：真读口→正文/投递/开工前 7 项；读不到→「未记录」但其余照画；
 * - 版式：正文在最上、状态条一行、时间线 ≤6 行、四组默认收起、失败态多第五组；
 * - 演示：顶上一行「演示数据」，四态可切。
 */
/**
 * 为什么这条用例留在产品侧（2026-12-18 W5 搬家时定）：它要用**真实产品文案表**
 * （`resolveProductTextKey`）断言读者可见句子；能力包不许 import 产品文案，换成夹具就等于
 * 不再测真句子。组件本身已搬进 `@capabilities/we-media/ui`，这里是从产品侧经公开入口做的
 * 集成断言——因此它的归属是产品，不是「没搬完的残留」。
 */
const t = (key: string): string => resolveProductTextKey('zh-CN', key)

const item = (status: WorkLogListItem['status']): WorkLogListItem => ({
  seq: 1,
  workKey: 'askbot:run-1',
  revision: 1,
  actorKey: 'zodiac-snake',
  moduleId: null,
  eventKind: 'post-run',
  status,
  titleKey: 'title.key',
  titleParams: {},
  occurredAt: '2026-12-12T06:35:00.000Z',
  recordedAt: '2026-12-12T06:35:00.000Z',
  bodyState: 'ok',
  detailRef: {}
} as unknown as WorkLogListItem)

const detailOf = (status: WorkLogListItem['status']): WorkLogDetail => ({
  workKey: 'askbot:run-1',
  items: [item(status)],
  bodyState: 'ok'
})

const source: PostRunSource = {
  post: {
    postId: 'p1',
    groupName: '巳蛇·新闻编辑模块',
    groupFallback: 0,
    state: 'published',
    boardState: 'sent',
    currentVersion: 1,
    version: { version: 1, title: '银行宕机那天，钱没跑', bodyText: '正文全文', contentHash: 'h', writer: 'zodiac-snake', writerFallback: 0 },
    evidence: []
  },
  traces: {
    material: { title: '渣打宕机', source: 'Reuters' },
    question: '钱会往哪跑？',
    audience: { circle: '持币人', ticker: 'BTC' },
    conduction: { kind: '有', basis: '稳定币净流入' },
    readings: [{ metric: 'BTC 现价', value: '87,040', unit: 'USD', at: '14:18', source: 'CoinDesk' }],
    moneyAnswer: '不加仓',
    layout: '五段',
    chainSteps: [1, 2, 3, 4, 5, 6].map((n) => ({ n, step: `步${n}`, text: `第${n}句` })),
    beats: { luo: 1, duan: 3, shou: 6 },
    segments: { title: [0, 22] },
    candidates: null,
    brief: null,
    arguments: null,
    emotion: null
  },
  attempts: [{ postId: 'p1', version: 1, channelId: 'telegram', attemptNo: 1, result: 'sent', externalMessageId: 'tg-1', at: Date.UTC(2026, 11, 12, 6, 41) }]
} as unknown as PostRunSource

let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

/**
 * 真实树里这一页挂在 `AppShellView` 的 `ConfigProvider` 底下，`autoInsertSpace` 由**那一处**统一关掉
 * （`WINDOW_ANTD_BUTTON_CONFIG`）。所以用例也要挂同一个 provider：裸渲染测到的是 antd 默认值，
 * 「发布」会变成「发 布」——那是测试环境与线上不一致，不是线上坏了。
 */
function renderBody(props: Parameters<typeof PostRunDetailBody>[0]): HTMLDivElement {
  act(() => root?.render(
    createElement(ConfigProvider, { button: WINDOW_ANTD_BUTTON_CONFIG },
      createElement(ToastHost, null, createElement(PostRunDetailBody, props)))
  ))
  return host as HTMLDivElement
}

describe('发稿单抽屉内容：数据', () => {
  it('真读口：正文、投递四值、开工前 7 项都画出来', () => {
    const model = buildPostRunDetail(detailOf('succeeded'), source)
    expect(model.post?.title).toBe('银行宕机那天，钱没跑')
    expect(model.send).toBe('sent')
    expect(model.phone).toBe('ok')
    expect(model.prep.material.state === 'recorded' && model.prep.material.value).toBe('渣打宕机 · Reuters')
    expect(model.prep.readings.state === 'recorded' && model.prep.readings.value[0]?.metric).toBe('BTC 现价')
    expect(model.prep.outline.state === 'recorded' && model.prep.outline.value.chainSteps).toHaveLength(6)
    expect(model.deliver.channel.state === 'recorded' && model.deliver.channel.value).toBe('telegram')
  })

  it('读不到这一单：正文缺席但别的照画，缺的记「缺字段」而不是编一个', () => {
    const model = buildPostRunDetail(detailOf('succeeded'), null)
    expect(model.post).toBeNull()
    expect(model.prep.material.state).toBe('missing')
    expect(model.prep.candidates.state).toBe('missing')
    expect(model.prep.candidates.state === 'missing' && model.prep.candidates.missing).toBe('field')
    expect(model.products.quotes.state === 'missing' && model.products.quotes.missing).toBe('field')
  })

  it('账上已发出、工作记录写失败：按成功画，并标「记录说失败（以账为准）」', () => {
    const model = buildPostRunDetail(detailOf('failed'), source)
    expect(model.send).toBe('sent')
    expect(model.outcome).toBe('ok')
    expect(model.conflict).toBe(true)
  })

  it('账上已发布但没有投递尝试：稿成、未投递（不是失败）', () => {
    const boardOnly = { ...source, attempts: [] } as unknown as PostRunSource
    const model = buildPostRunDetail(detailOf('failed'), boardOnly)
    expect(model.outcome).toBe('partial')
    expect(model.send).toBe('none')
  })

  it('键在、值为 null：「这一单没记」（中性），不是「库里没这个字段」（琥珀）', () => {
    const model = buildPostRunDetail(detailOf('succeeded'), source)
    expect(model.prep.candidates.state === 'missing' && model.prep.candidates.missing).toBe('run')
    expect(model.prep.brief.state === 'missing' && model.prep.brief.missing).toBe('run')
    expect(model.prep.args.state === 'missing' && model.prep.args.missing).toBe('run')
    expect(model.prep.mood.state === 'missing' && model.prep.mood.missing).toBe('run')
    // 各棒原文没落库：键都不在 → 琥珀。
    expect(model.products.quotes.state === 'missing' && model.products.quotes.missing).toBe('field')
  })

  it('论证数组能画成 ①…｜依据；内部频道码不上屏', () => {
    const withArgs = {
      ...source,
      traces: { ...source.traces, arguments: [{ n: 1, text: '宕机期间 BTC 未跌', basis: '24h −0.4%' }] },
      attempts: [{ postId: 'p1', version: 1, channelId: 'channel:enabled-targets', attemptNo: 1, result: 'sent', at: Date.UTC(2026, 11, 12, 6, 41) }]
    } as unknown as PostRunSource
    const model = buildPostRunDetail(detailOf('succeeded'), withArgs)
    expect(model.prep.args.state === 'recorded' && model.prep.args.value).toContain('① 宕机期间 BTC 未跌')
    expect(model.deliver.channel.state === 'missing').toBe(true)
  })

  it('还在跑 / 失败：结论与失败组跟着变', () => {
    expect(buildPostRunDetail(detailOf('running'), null).outcome).toBe('run')
    const failed = buildPostRunDetail(detailOf('failed'), null)
    expect(failed.outcome).toBe('fail')
    expect(failed.failure).not.toBeNull()
    expect(failed.failure?.code.state).toBe('missing')
  })
})

describe('没有记录时不摆一屏「未记录」（2026-12-12 用户）', () => {
  it('全空单：只说一句「数据未上报」，不出现「未记录」与任何组头', () => {
    const el = renderBody({ detail: detailOf('succeeded'), source: null, demo: null, resolveText: t })
    const all = el.textContent ?? ''
    expect(all).toContain('数据未上报')
    expect(all).not.toContain('未记录')
    // 整单连正文都没有：只说一句「数据未上报」，不摆一排空组。
    expect(all).not.toContain('开工前')
    expect(all).not.toContain('发布与投递')
    // 正文与状态条照常显示（这一单有投递尝试时才有；这里没有，状态条仍在）。
    expect(all).toContain('成稿成功')
  })

  it('部分有：只显示有的行，没有的行不出现', () => {
    const partial = {
      ...source,
      traces: { material: { title: '渣打宕机', source: 'Reuters' }, question: '钱会往哪跑？' }
    } as unknown as PostRunSource
    const el = renderBody({ detail: detailOf('succeeded'), source: partial, demo: null, resolveText: t })
    const all = el.textContent ?? ''
    expect(all).toContain('素材')
    expect(all).toContain('问题')
    expect(all).not.toContain('未记录')
    expect(all).not.toContain('候选')
    expect(all).not.toContain('心情')
    expect(all).toContain('开工前')
    // 分组框始终在：其余组照常出现，组内没有记录时是「暂无记录」。
    expect(all).toContain('产物')
    expect(all).toContain('群与协作')
    expect(all).toContain('发布与投递')
    expect(all).toContain('暂无记录')
  })

  it('分组全空：组头仍在，组内只有一行「暂无记录」', () => {
    const onlyDeliver = {
      ...source,
      traces: {}
    } as unknown as PostRunSource
    const el = renderBody({ detail: detailOf('succeeded'), source: onlyDeliver, demo: null, resolveText: t })
    const all = el.textContent ?? ''
    // 分组框本身始终显示（用户 2026-12-12）；组内空则一行「暂无记录」。
    expect(all).toContain('开工前')
    expect(all).toContain('产物')
    expect(all).toContain('过程')
    expect(all).toContain('暂无记录')
    // 发布与投递有真值（幂等键 v1）。
    expect(all).toContain('发布与投递')
  })
})

describe('发稿单抽屉内容：版式', () => {
  it('演示态：屏幕上不显示任何演示提示，也不重复头像＋名字（2026-12-12 用户）', () => {
    const el = renderBody({ detail: detailOf('succeeded'), resolveText: t, demo: 'ok' })
    expect(el.textContent ?? '').not.toContain('演示数据')
    expect(el.querySelectorAll('.post-run__demo-pick').length).toBe(0)
    expect(el.querySelector('.post-run__byline-name')).toBeNull()
    expect(el.querySelector('.post-run__avatar')).toBeNull()
    const publish = el.querySelector<HTMLButtonElement>('.post-run__publish')
    expect(publish?.textContent).toBe('发布')
    expect(publish?.disabled).toBe(true)
    expect(publish?.getAttribute('title')).toBe('发布动作还没接入')
    // 「已发送」整颗删掉（投递信息在下面的分组里看）。
    expect(el.textContent ?? '').not.toContain('已发送')
    // 复制只有一颗，在标题行里；同一屏不许两个复制。
    const copies = [...el.querySelectorAll('button')]
      .filter((button) => (button.getAttribute('aria-label') ?? '').includes('复制'))
    expect(copies.length).toBe(1)
    expect(copies[0].closest('.post-run__title-row')).not.toBeNull()
    expect(el.querySelector('.post-run__post-title')?.textContent).toBe('银行宕机那天，钱没跑')
    expect(el.querySelector('.post-run__status')?.textContent).toContain('成稿成功')
    expect(el.querySelectorAll('.post-run__tl-row').length).toBe(6)
    const all = el.textContent ?? ''
    expect(all).toContain('开工前')
    expect(all).toContain('产物')
    expect(all).toContain('群与协作')
    expect(all).toContain('发布与投递')
    expect(all).not.toContain('失败四件')
  })

  it('失败态多第五组「失败四件」', () => {
    const el = renderBody({ detail: detailOf('failed'), resolveText: t, demo: 'fail' })
    expect(el.querySelector('.post-run__status')?.textContent).toContain('成稿未成')
    const all = el.textContent ?? ''
    expect(all).toContain('失败四件')
    expect(all).toContain('审稿不过')
  })

  it('进行中：发布按钮仍是禁用态（动作没接），屏上没有「已发送」', () => {
    const el = renderBody({ detail: detailOf('running'), resolveText: t, demo: 'run' })
    expect(el.querySelector<HTMLButtonElement>('.post-run__publish')?.disabled).toBe(true)
    expect(el.textContent ?? '').not.toContain('已发送')
  })
})

describe('演示开关：默认看真数据（2026-12-12 用户）', () => {
  it('没给开关就是真数据；给了 state 才进演示态；real 显式关掉', () => {
    expect(postRunDemoState('', null)).toBeNull()
    expect(postRunDemoState('?state=ok', null)).toBe('ok')
    expect(postRunDemoState('?state=fail', null)).toBe('fail')
    expect(postRunDemoState('?state=real', null)).toBeNull()
    expect(postRunDemoState('?state=whatever', null)).toBeNull()
  })
})
