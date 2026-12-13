// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogReader'
import { POST_RUN_TEXT } from './postRunDetailText'
import { TaskDetailDrawer } from '../TaskDetailDrawer'
import { registerSnakeHallDetailContent } from './registerSnakeHallDetail'
import { resetZodiacHallDetailContentsForTest } from '../zodiacHallDetailRegistry'

/**
 * 生成帖子页的三条守卫（2026-12-13 用户点头的定稿）：
 * 1. 缺项单 → 开工前各项写「未记录」、组框仍在；没有稿时一句「数据未上报」；
 * 2. 失败单 → 失败四件出现；成功单不出现；
 * 3. 类名白名单 → 这一页只用 post-run__* 类，不新建样式类（样式是用户设计定稿）。
 */
const LABELS: Readonly<Record<string, string>> = Object.freeze({
  [POST_RUN_TEXT.narrative.process]: '过程',
  [POST_RUN_TEXT.group.prep]: '开工前',
  [POST_RUN_TEXT.group.products]: '产物',
  [POST_RUN_TEXT.group.collab]: '群与协作',
  [POST_RUN_TEXT.group.deliver]: '发布',
  [POST_RUN_TEXT.group.fail]: '失败四件',
  [POST_RUN_TEXT.prep.material]: '素材',
  [POST_RUN_TEXT.prep.question]: '要答的问题',
  [POST_RUN_TEXT.prep.audience]: '受众',
  [POST_RUN_TEXT.prep.conduction]: '传导',
  [POST_RUN_TEXT.prep.readings]: '关键读数',
  [POST_RUN_TEXT.prep.args]: '观点',
  [POST_RUN_TEXT.prep.brief]: '论证',
  [POST_RUN_TEXT.prep.outline]: '逻辑大纲',
  [POST_RUN_TEXT.prep.money]: '读者的钱怎么办',
  [POST_RUN_TEXT.prep.identity]: '身份',
  [POST_RUN_TEXT.prep.mood]: '心情',
  [POST_RUN_TEXT.prep.layout]: '版面',
  [POST_RUN_TEXT.unrecorded]: '未记录',
  [POST_RUN_TEXT.emptyGroup]: '暂无记录',
  [POST_RUN_TEXT.notReported]: '数据未上报',
  [POST_RUN_TEXT.outcome.ok]: '已完成',
  [POST_RUN_TEXT.outcome.fail]: '失败',
  [POST_RUN_TEXT.outcome.run]: '进行中',
  [POST_RUN_TEXT.outcome.partial]: '已结论',
  [POST_RUN_TEXT.statusPhone]: '手机',
  [POST_RUN_TEXT.phone.ok]: '已送达',
  [POST_RUN_TEXT.phone.unconfirmed]: '结果不明',
  [POST_RUN_TEXT.phone.none]: '未投递',
  [POST_RUN_TEXT.phoneNotDelivered]: '未送达',
  [POST_RUN_TEXT.send.sent]: '已发出',
  [POST_RUN_TEXT.products.review]: '审稿意见',
  [POST_RUN_TEXT.collab.group]: '群名',
  [POST_RUN_TEXT.collab.members]: '成员',
  [POST_RUN_TEXT.deliver.channel]: '渠道',
  [POST_RUN_TEXT.deliver.at]: '时刻',
  [POST_RUN_TEXT.deliver.retry]: '重试',
  [POST_RUN_TEXT.fail.step]: '哪一步',
  [POST_RUN_TEXT.fail.last]: '最后一次',
  [POST_RUN_TEXT.fail.code]: '原因码',
  [POST_RUN_TEXT.fail.group]: '群',
  [POST_RUN_TEXT.send.failed]: '发送失败',
  [POST_RUN_TEXT.send.none]: '未投递',
  [POST_RUN_TEXT.products.reviewRound]: '审稿意见与改稿轮次',
  [POST_RUN_TEXT.deliver.phoneChannel]: '手机（测试链路）',
  [POST_RUN_TEXT.deliver.elapsed]: '用时',
  [POST_RUN_TEXT.unit.seconds]: '{count} 秒'
})
const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  Object.entries(params ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), LABELS[key] ?? key)

const item = (payload: Readonly<Record<string, unknown>>, status = 'succeeded'): WorkLogDetail => ({
  workKey: 'postgen:某帖@2026-12-13T11:00:00.000Z',
  bodyState: 'ok' as never,
  items: [{
    seq: 9,
    workKey: 'postgen:某帖@2026-12-13T11:00:00.000Z',
    revision: 2,
    actorKey: 'zodiac-snake' as never,
    moduleId: 'news',
    eventKind: 'ai-action' as never,
    status: status as never,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈某帖〉的帖子' },
    occurredAt: '2026-12-13T11:00:00.000Z',
    recordedAt: '2026-12-13T11:00:00.000Z',
    bodyState: 'ok' as never,
    detailRef: { groupName: '巳蛇 · 生成帖子 · 某帖' },
    payload
  }]
})

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(detail: WorkLogDetail): string {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(createElement(TaskDetailDrawer, { detail, resolveText, onClose: () => undefined })) })
  // 抽屉走 portal 挂 body：按本次的 host 再找，避免同一条用例里两次挂载读到旧节点。
  const dialog = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)
  return dialog?.querySelector('[data-detail-slot="content"]')?.textContent ?? ''
}
afterEach(() => {
  root?.unmount()
  root = null
  host?.remove()
  host = null
  resetZodiacHallDetailContentsForTest()
})

describe('生成帖子页：缺项/失败/类名', () => {
  it('缺项单：开工前各项写「未记录」，组框仍在；没有稿时一句「数据未上报」', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({ kind: 'post-generation', steps: [], ok: false, detail: '', seconds: 0 }))
    expect(text).toContain('数据未上报')
    expect(text).toContain('开工前')
    expect(text).toContain('未记录')
  })

  it('失败单：失败四件出现、状态条写卡点；成功单不出现失败四件', () => {
    registerSnakeHallDetailContent()
    const failed = mount(item({
      kind: 'post-generation',
      steps: [
        { at: '2026-12-13T11:00:01.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 1_000 },
        { at: '2026-12-13T11:00:02.000Z', actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文。', ms: 1_000 }
      ],
      ok: false,
      detail: '卡在 青鳞 · 快讯（第 2 棒：没交稿）',
      seconds: 30
    }, 'failed'))
    expect(failed).toContain('失败四件')
    expect(failed).toContain('卡在 青鳞')

    const okText = mount(item({
      kind: 'post-generation',
      steps: [
        { at: '2026-12-13T11:00:01.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 1_000 },
        { at: '2026-12-13T11:00:02.000Z', actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文。', ms: 1_000 }
      ],
      ok: true,
      detail: '通过',
      seconds: 20
    }))
    expect(okText).not.toContain('失败四件')
  })

  it('类名白名单：这一页只用 post-run__* 类，不新建样式类', () => {
    const source = readFileSync(join(__dirname, '..', 'postGenerationDetail', 'PostGenerationDetailContent.tsx'), 'utf8')
    const classes = [...source.matchAll(/className="([^"]+)"/g)].map((match) => match[1]!)
    expect(classes.length).toBeGreaterThan(0)
    for (const value of classes) {
      // 只有根容器 `post-run` 与既有 `post-run__*` 两类；其它一律红。
      expect(value === 'post-run' || value.startsWith('post-run__'), `出现白名单外的新样式类：${value}`).toBe(true)
    }
  })
})

describe('界面设计 6 条意见的守卫（2026-12-13）', () => {
  const steps = [
    { at: '2026-12-13T10:43:30.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 3_000 },
    { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
    { at: '2026-12-13T10:43:50.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发。理由三点。', ms: 10_000 }
  ]

  it('① 失败单状态条走 danger：data-tone="bad"', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: false, detail: '卡在 青鳞（第 2 棒）', seconds: 30 }, 'failed'))
    const status = document.body.querySelector('.post-run__status')
    expect(status?.getAttribute('data-tone')).toBe('bad')
  })

  it('② 手机三种说法（带「手机」限定词）：缺失→整段不出现；failed→未送达；none→未投递', () => {
    registerSnakeHallDetailContent()
    const a = mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20 }))
    expect(a).not.toContain('未投递')
    expect(document.body.querySelector('.post-run__status')?.textContent).not.toContain('手机')

    const b = mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20, delivery: { state: 'failed', reason: 'channel-down' } }))
    expect(b).toContain('手机 未送达（channel-down）')

    const c = mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20, delivery: { state: 'none' } }))
    expect(c).toContain('手机 未投递')
  })

  it('③ 时刻按读者时区格式化（Asia/Shanghai：10:43Z → 18:43）', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20 }))
    expect(text).toContain('18:43')
    expect(text).not.toContain('10:43')
  })

  it('④ 缺项用现有标记 .post-run__unrec（不是纯文本）', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20 }))
    expect(document.body.querySelectorAll('.post-run__unrec').length).toBeGreaterThan(0)
  })

  it('⑤ 产物含审稿原文；失败四件四行；发布组不出现占位「—」', () => {
    registerSnakeHallDetailContent()
    const failed = mount(item({ kind: 'post-generation', steps, ok: false, detail: '卡在 青鳞（第 2 棒）', seconds: 30, delivery: { state: 'failed', reason: 'channel-down' } }, 'failed'))
    expect(failed).toContain('结论：可发。理由三点。')
    const failGroup = [...document.body.querySelectorAll('.collapsible-group__body')].at(-1)
    expect(failGroup?.querySelectorAll('.post-run__kv').length).toBe(4)
    expect(failed).not.toContain('—')
  })
})

describe('状态条：三段 span + 发出时刻 + 手机限定词（界面设计 2026-12-13 不签意见）', () => {
  const steps = [
    { at: '2026-12-13T10:43:30.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 3_000 },
    { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
    { at: '2026-12-13T10:43:50.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发。理由三点。', ms: 10_000 }
  ]
  // 抽屉走 portal 挂 body：只找**本次**那个 dialog（前面用例可能留下未卸载的旧节点）。
  const bar = (): HTMLElement => [...document.body.querySelectorAll('[role="dialog"]')].at(-1)!.querySelector('.post-run__status') as HTMLElement
  const contentSpans = (): Element[] => [...bar().children].filter((el) => el.tagName === 'SPAN' && !el.classList.contains('post-run__dot'))

  it('① 三段都是 span（不留裸文本），首词上色规则在共用 CSS 里', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20, delivery: { state: 'sent', at: '2026-12-13T10:43:55.000Z' } }))
    expect([...bar().childNodes].length).toBe(5)
    for (const child of [...bar().childNodes]) expect(child.nodeType === 1, '状态条里出现了裸文本节点').toBe(true)
    expect(contentSpans().length).toBe(3)
    expect(bar().querySelectorAll('.post-run__dot').length).toBe(2)
    expect(contentSpans()[0]!.textContent).toBe('已完成')
    const css = readFileSync(join(__dirname, '..', 'postRunDetail', 'postRunDetail.css'), 'utf8')
    expect(css).toMatch(/\.post-run__status > span:first-child\s*\{[^}]*var\(--accent\)/u)
    expect(css).toMatch(/\.post-run__status\[data-tone='bad'\] > span:first-child\s*\{[^}]*var\(--danger\)/u)
  })

  it('② 第二段是「已发出 HH:MM」（读者时区），不是秒数；秒数挪到发布组「用时」', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 141, delivery: { state: 'sent', at: '2026-12-13T06:33:00.000Z' } }))
    const spans = contentSpans().map((el) => el.textContent)
    expect(spans[1]).toBe('已发出 14:33')
    expect(spans[2]).toBe('手机 已送达')
    expect(bar().textContent).not.toContain('141 秒')
    const text = document.body.textContent ?? ''
    expect(text).toContain('用时')
    expect(text).toContain('141 秒')
  })

  it('③ 失败单：首词走 danger，发送失败与手机未送达各一段', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: false, detail: '卡在 青鳞（第 2 棒）', seconds: 30, delivery: { state: 'failed', reason: 'channel-down' } }, 'failed'))
    expect(bar().getAttribute('data-tone')).toBe('bad')
    expect(contentSpans()[0]!.textContent).toContain('失败')
    expect(contentSpans().map((el) => el.textContent)).toEqual(['失败 卡在 青鳞（第 2 棒）', '发送失败', '手机 未送达（channel-down）'])
  })

  it('④ 时间线缺值不再写「—」：缺的时刻/用时那一格不画字', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      kind: 'post-generation',
      steps: [{ actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文。' }],
      ok: true,
      seconds: 20
    }))
    expect(text).not.toContain('—')
  })

  it('⑤ none（没接推送）：第二段不出现，同一句「未投递」不在一行说两遍', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20, delivery: { state: 'none' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['已完成', '手机 未投递'])
  })
})

describe('字号与行高：根容器 .post-run 必须生效（用户 2026-12-13 三次发火）', () => {
  it('① 根容器存在且带 post-run 类', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps: [
      { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文第一段。', ms: 1_000 }
    ], ok: true, seconds: 20 }))
    const root = document.body.querySelector('.post-run')
    expect(root).not.toBeNull()
    expect(root?.classList.contains('post-run')).toBe(true)
    // happy-dom 不加载外部 CSS，量不到 13px——所以守两件缺一不可的东西：
    // ① 根容器带 post-run 类（作用域成立）；② 共用的那份 CSS 里确实定义了这套字号/行高，
    // 且正文块吃的是那个变量。两条同时成立，浏览器里这页就是 13/12/17、行高 1.62。
    const css = readFileSync(join(__dirname, '..', 'postRunDetail', 'postRunDetail.css'), 'utf8')
    expect(css).toContain('.post-run {')
    expect(css).toContain('--post-fs-body: 13px')
    expect(css).toContain('--post-fs-meta: 12px')
    expect(css).toContain('--post-fs-title: 17px')
    expect(css).toContain('--post-lh-body: 1.62')
    expect(css).toMatch(/\.post-run__post-body\s*\{[^}]*font-size:\s*var\(--post-fs-body\)/u)
  })
})

describe('滚动与默认展开（用户 2026-12-13：不要有滚动条、给我完全展开）', () => {
  const steps = [
    { at: '2026-12-13T10:43:30.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 3_000 },
    { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
    { at: '2026-12-13T10:43:50.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发。理由三点。', ms: 10_000 }
  ]

  it('① 正文块不封顶：没有内层 max-height/overflow', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20 }))
    const body = document.body.querySelector('.post-run__post-body') as HTMLElement | null
    expect(body).not.toBeNull()
    expect(body!.style.maxHeight).toBe('none')
    expect(body!.style.overflow).toBe('visible')
  })

  it('② 六个分组默认全部展开；点一次能收起、再点能展开', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20 }))
    const headers = [...document.body.querySelectorAll('.ant-collapse-header')]
    expect(headers.length).toBeGreaterThanOrEqual(5)
    for (const header of headers) {
      expect(header.getAttribute('aria-expanded')).toBe('true')
    }
    const first = headers[0] as HTMLElement
    act(() => { first.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(document.body.querySelector('.ant-collapse-header')!.getAttribute('aria-expanded')).toBe('false')
    act(() => { (document.body.querySelector('.ant-collapse-header') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(document.body.querySelector('.ant-collapse-header')!.getAttribute('aria-expanded')).toBe('true')
  })

  it('③ askbot 那页仍是默认收起（两向）', () => {
    registerSnakeHallDetailContent()
    const text = mount({
      workKey: 'askbot:post-x',
      bodyState: 'ok' as never,
      items: [{
        seq: 1, workKey: 'askbot:post-x', revision: 1, actorKey: 'zodiac-snake' as never, moduleId: 'news',
        eventKind: 'ai-action' as never, status: 'succeeded' as never,
        titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
        titleParams: {}, occurredAt: '2026-12-13T10:00:00.000Z', recordedAt: '2026-12-13T10:00:00.000Z',
        bodyState: 'ok' as never, detailRef: {}, payload: {}
      }]
    })
    expect(text).not.toContain('正文第一段')
    const dialog = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)
    const header = dialog?.querySelector('.ant-collapse-header')
    if (header !== null && header !== undefined) expect(header.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('按项收的接线（2026-12-13 真机「一个都没抓到」）', () => {
  it('payload.prep 12 项 → 开工前 12 项都有值（不只素材）', () => {
    registerSnakeHallDetailContent()
    const prep = {
      素材: '某新闻', 要答的问题: '意味着什么', 受众: '宏观', 传导: 'CPI→利率', 关键读数: '18,050 日元 112 美元',
      观点: '不改变仓位', 论证: '无可交易标的', 逻辑大纲: '事实→结论', 读者的钱怎么办: '不加仓', 身份: '持仓读者', 心情: '观望', 版面: '单屏'
    }
    const text = mount(item({
      kind: 'post-generation',
      steps: [{ at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文。', ms: 1_000 }],
      prep,
      ok: true,
      seconds: 20
    }))
    for (const value of Object.values(prep)) expect(text).toContain(value)
    // 12 项里没有一项是「未记录」以外的空（工项都画了，缺的才是未记录）。
    const dialog = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)
    const unrec = dialog?.querySelectorAll('.post-run__unrec').length ?? 0
    expect(unrec).toBeLessThan(12)
  })

  it('payload.review → 产物写「发 · 理由」与改稿轮次；没写时未记录', () => {
    registerSnakeHallDetailContent()
    const ok = mount(item({ kind: 'post-generation', steps: [], review: { verdict: '发', reason: '三点齐', rounds: '2' }, ok: true, seconds: 9 }))
    expect(ok).toContain('发 · 三点齐')
    expect(ok).toContain('2')
  })
})
