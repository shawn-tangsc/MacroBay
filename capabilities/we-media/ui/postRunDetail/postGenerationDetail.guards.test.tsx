// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('./PostGenNewsroomDetail', () => ({
  PostGenNewsroomDetail: (props: { fallback: ReactElement }) => props.fallback
}))

import type { WorkLogDetail } from '@platform/agent-hall'
import { POST_RUN_TEXT } from './postRunDetailText'
import { actorDisplayOf } from '../postGenerationDetail/postGenerationDetailParts'
import { registerSnakeHallDetailContent } from './registerSnakeHallDetail'
import { resetHallDetailContentsForTest, resolveHallDetailContent } from '@platform/agent-hall/desktop/detailRegistry'

/**
 * 角色显示名在装配期由产品送进来；能力包用例自己登记一份新闻编辑部的夹具
 * （只用于「按真名认人」这判据，不 import 产品角色表）。
 */
import { registerPostAgentDirectory } from '../../agents/agentDirectory'
registerPostAgentDirectory([
  { agentId: 'zodiac-snake', title: '巳蛇 · 新闻编辑部', zh: '巳蛇', en: 'Snake', emoji: '🐍' },
  { agentId: 'publish-writer-bailin', title: '白鳞 · 选题', zh: '白鳞', en: 'Bailin', emoji: '🪶' },
  { agentId: 'publish-writer-qinglin', title: '青鳞 · 快讯', zh: '青鳞', en: 'Qinglin', emoji: '⚡' },
  { agentId: 'publish-writer-molin', title: '墨鳞 · 观点评论', zh: '墨鳞', en: 'Molin', emoji: '🖋️' },
  { agentId: 'publish-writer-jinlin', title: '金鳞 · 盘口', zh: '金鳞', en: 'Jinlin', emoji: '📈' },
  { agentId: 'publish-writer-yinlin', title: '银鳞 · 深评', zh: '银鳞', en: 'Yinlin', emoji: '🔍' },
  { agentId: 'publish-material-canglin', title: '苍鳞 · 素材', zh: '苍鳞', en: 'Canglin', emoji: '📚' }
])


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
  [POST_RUN_TEXT.prep.question]: '问题',
  [POST_RUN_TEXT.prep.audience]: '受众与标的',
  [POST_RUN_TEXT.prep.conduction]: '传导',
  [POST_RUN_TEXT.prep.readings]: '关键读数',
  [POST_RUN_TEXT.prep.args]: '论证',
  [POST_RUN_TEXT.prep.brief]: '简报',
  [POST_RUN_TEXT.prep.outline]: '逻辑大纲',
  [POST_RUN_TEXT.prep.money]: '钱怎么办',
  [POST_RUN_TEXT.prep.identity]: '身份',
  [POST_RUN_TEXT.prep.mood]: '心情',
  [POST_RUN_TEXT.prep.layout]: '版面',
  [POST_RUN_TEXT.unrecorded]: '未记录',
  [POST_RUN_TEXT.emptyGroup]: '暂无记录',
  [POST_RUN_TEXT.notReported]: '数据未上报',
  [POST_RUN_TEXT.outcome.ok]: '成稿成功',
  [POST_RUN_TEXT.outcome.fail]: '成稿未成',
  [POST_RUN_TEXT.outcome.run]: '进行中',
  [POST_RUN_TEXT.outcome.partial]: '已结论',
  [POST_RUN_TEXT.outcome.refused]: '本次不写',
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
  [POST_RUN_TEXT.deliver.channelPhone]: '手机',
  [POST_RUN_TEXT.deliver.elapsed]: '用时',
  [POST_RUN_TEXT.unit.seconds]: '{count} 秒',
  [POST_RUN_TEXT.deliverState.sent]: '已推送手机',
  [POST_RUN_TEXT.deliverState.failed]: '没推到手机',
  [POST_RUN_TEXT.deliverState.unconfirmed]: '推了手机但没回执',
  [POST_RUN_TEXT.deliverState.nochannel]: '无可用频道',
  [POST_RUN_TEXT.deliverState.none]: '未推送手机',
  [POST_RUN_TEXT.deliverState.confirmed]: '已发',
  // 2026-12-14 十一棒定稿规格新增的键（③④⑥⑦＋提示词）。
  [POST_RUN_TEXT.group.judgement]: '判断',
  [POST_RUN_TEXT.group.material]: '素材',
  [POST_RUN_TEXT.group.outline]: '大纲',
  [POST_RUN_TEXT.group.review]: '审稿',
  [POST_RUN_TEXT.judgement.initial]: '初判',
  [POST_RUN_TEXT.judgement.reader]: '申猴判读',
  [POST_RUN_TEXT.judgement.unavailable]: '这份判读没读到',
  [POST_RUN_TEXT.judgement.fallback]: '评分兜底',
  [POST_RUN_TEXT.material.title]: '素材标题',
  [POST_RUN_TEXT.material.source]: '来源与链接',
  [POST_RUN_TEXT.material.publishedAt]: '发布时间',
  [POST_RUN_TEXT.outline.segmentNo]: '第 {n} 段',
  [POST_RUN_TEXT.outline.beat]: '三拍',
  [POST_RUN_TEXT.outline.five]: '五段',
  [POST_RUN_TEXT.reviewStage.card]: '审卡与大纲',
  [POST_RUN_TEXT.reviewStage.draft]: '审正文',
  [POST_RUN_TEXT.reviewStage.title]: '审标题',
  [POST_RUN_TEXT.reviewStage.final]: '终审',
  [POST_RUN_TEXT.products.roundN]: '第 {n} 轮',
  [POST_RUN_TEXT.actorUnknown]: '未知角色',
  // 契约字段（schema: 2）的标签。
  [POST_RUN_TEXT.judgement.writer]: '写手',
  [POST_RUN_TEXT.judgement.styleDefaulted]: '（按默认）',
  [POST_RUN_TEXT.judgement.styleDefaultedNote]: '初判没定体裁，按默认走',
  [POST_RUN_TEXT.judgement.form.opinionComment]: '观点评论',
  [POST_RUN_TEXT.stepTimes]: '交过 {count} 次',
  [POST_RUN_TEXT.group.receipt]: '回执',
  [POST_RUN_TEXT.receipt.hook]: '爆点',
  [POST_RUN_TEXT.receipt.call]: '判断',
  [POST_RUN_TEXT.receipt.evidence]: '依据',
  [POST_RUN_TEXT.receipt.counterEvidence]: '反证',
  [POST_RUN_TEXT.receipt.invalidation]: '失效条件',
  [POST_RUN_TEXT.receipt.identity]: '身份',
  [POST_RUN_TEXT.prep.pain]: '痛点',
  [POST_RUN_TEXT.prep.itch]: '痒点',
  [POST_RUN_TEXT.prep.payoff]: '爽点',
  [POST_RUN_TEXT.judgement.style]: '体裁',
  [POST_RUN_TEXT.fail.stepUnknown]: '未知步骤',
  [POST_RUN_TEXT.material.fact]: '事实句',
  [POST_RUN_TEXT.material.quotes]: '原文引句',
  [POST_RUN_TEXT.material.readings]: '读数明细',
  [POST_RUN_TEXT.material.conduction]: '传导',
  [POST_RUN_TEXT.material.invalidation]: '失效条件',
  [POST_RUN_TEXT.outline.judgment]: '判断',
  [POST_RUN_TEXT.outline.data]: '数据',
  [POST_RUN_TEXT.outline.conversion]: '换算',
  [POST_RUN_TEXT.outline.action]: '行动',
  [POST_RUN_TEXT.outline.cost]: '成本与门槛',
  [POST_RUN_TEXT.outline.sentiment]: '情绪落点',
  [POST_RUN_TEXT.review.verdict]: '结论',
  [POST_RUN_TEXT.review.reason]: '理由',
  [POST_RUN_TEXT.review.rounds]: '改稿轮次',
  [POST_RUN_TEXT.unrecordedWhy.field]: '库里没有这个字段',
  [POST_RUN_TEXT.unrecordedWhy.run]: '这一单没记'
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
function mount(detail: WorkLogDetail, resolver: typeof resolveText = resolveText): string {
  // 同一用例里会连挂两三次（失败单／成功单对照）：先把上一棵树按 act 卸掉，
  // 否则旧那棵树在后台补状态更新，React 记成「not wrapped in act」，收尾时冒 unhandled error。
  if (root !== null) act(() => { root!.unmount() })
  host?.remove()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const renderer = resolveHallDetailContent('zodiac-snake')
  act(() => {
    root!.render(
      createElement(
        'div',
        { role: 'dialog' },
        createElement(
          'div',
          { 'data-detail-slot': 'content' },
          renderer === undefined ? null : renderer(detail as never, resolver)
        )
      )
    )
  })
  // 抽屉走 portal 挂 body：按本次的 host 再找，避免同一条用例里两次挂载读到旧节点。
  const dialog = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)
  return dialog?.querySelector('[data-detail-slot="content"]')?.textContent ?? ''
}
afterEach(() => {
  // 卸载也放进 act：antd 折叠面板在卸载时会补一次状态更新，落在 act 外就被 React 记成
  // 「not wrapped in act」，worker 收尾时变成一条 unhandled error（2026-12-14 跑这页时出现过）。
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  resetHallDetailContentsForTest()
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

  it('类名白名单：两页只用 post-run__* 类，不新建样式类', () => {
    const files = [
      join(__dirname, '..', 'postGenerationDetail', 'PostGenerationDetailContent.tsx'),
      join(__dirname, 'PostRunDetailBody.tsx')
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      const classes = [...source.matchAll(/className="([^"]+)"/g)].map((match) => match[1]!)
      expect(classes.length, `${file} 一个类名都没扫到`).toBeGreaterThan(0)
      for (const value of classes) {
        // 只有根容器 `post-run` 与既有 `post-run__*` 两类；其它一律红。
        expect(value === 'post-run' || value.startsWith('post-run__'), `${file} 出现白名单外的新样式类：${value}`).toBe(true)
      }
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

  it('② 投递各值各写各的：没记录不画那段、failed 没推到手机、no-channel 无可用频道', () => {
    registerSnakeHallDetailContent()
    const withPost = { kind: 'post-generation', schema: 2, post: { title: '某帖标题', body: '正文第一段。' }, steps, ok: true, seconds: 20 }
    const a = mount(item(withPost))
    expect(document.body.querySelector('.post-run__status')?.textContent).not.toContain('没推到手机')

    const b = mount(item({ ...withPost, delivery: { state: 'failed', channel: 'phone', reason: 'channel-down' } }))
    expect(b).toContain('没推到手机')

    const c = mount(item({ ...withPost, delivery: { state: 'no-channel', channel: 'phone' } }))
    expect(c).toContain('无可用频道')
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

describe('状态条：两条轴（稿成不成／投递四值，用户 2026-12-14）', () => {
  const steps = [
    { at: '2026-12-13T10:43:30.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 3_000 },
    { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
    { at: '2026-12-13T10:43:50.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发。理由三点。', ms: 10_000 }
  ]
  const withPost = { kind: 'post-generation', schema: 2, post: { title: '某帖标题', body: '正文第一段。' }, steps, ok: true, seconds: 20 }
  const bar = (): HTMLElement => [...document.body.querySelectorAll('[role="dialog"]')].at(-1)!.querySelector('.post-run__status') as HTMLElement
  const contentSpans = (): Element[] => [...bar().children].filter((el) => el.tagName === 'SPAN' && !el.classList.contains('post-run__dot'))

  it('① 成稿成功 + 已推送手机时刻：两段都是 span，首词上色规则在共用 CSS 里', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...withPost, delivery: { state: 'sent', channel: 'phone', at: '2026-12-13T10:43:55.000Z' } }))
    for (const child of [...bar().childNodes]) expect(child.nodeType === 1, '状态条里出现了裸文本节点').toBe(true)
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', expect.stringMatching(/^已推送手机 (\d{2}-\d{2} )?18:43$/)])
    expect(bar().querySelectorAll('.post-run__dot').length).toBe(1)
    const css = readFileSync(join(__dirname, '..', 'postRunDetail', 'postRunDetail.css'), 'utf8')
    expect(css).toMatch(/\.post-run__status > span:first-child\s*\{[^}]*var\(--accent\)/u)
    expect(css).toMatch(/\.post-run__status\[data-tone='bad'\] > span:first-child\s*\{[^}]*var\(--danger\)/u)
  })

  it('② 投递失败不改结论：有稿 → 「成稿成功 · 没推到手机」，屏上不许出现「成稿未成」', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({ ...withPost, delivery: { state: 'failed', channel: 'phone', reason: 'channel-down' } }, 'failed'))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '没推到手机'])
    expect(text).not.toContain('成稿未成')
    expect(text).not.toContain('没发出去')
  })

  it('③ refused 是合格结论：药丸与状态条都说「本次不写」，黄不是红', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', schema: 2, post: { title: '', body: '' }, detail: '不写：素材没取到', seconds: 3 }, 'refused'))
    // 头部药丸已归壳（读平台 verdict 的 statusChip，产品 verdict 映射见 hallVerdict.test）；
    // 这里守本文档内容页自己的状态条：同一个「本次不写」，黄不是红。
    expect(contentSpans()[0]!.textContent).toContain('本次不写')
    expect(bar().getAttribute('data-tone')).toBe('warn')
  })

  it('④ 没成稿才是「成稿未成」：failed + 没有 post → danger，附业务原因原话', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', schema: 2, steps, ok: false, detail: '卡在审标题没等到巳蛇，稿没走完', seconds: 30 }, 'failed'))
    expect(bar().getAttribute('data-tone')).toBe('bad')
    expect(contentSpans()[0]!.textContent).toBe('成稿未成 卡在审标题没等到巳蛇，稿没走完')
  })

  it('⑤ 投递没做成也各有说法：推了手机但没回执／无可用频道；没有投递记录就不画那一段', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...withPost, delivery: { state: 'unconfirmed', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '推了手机但没回执'])
    mount(item({ ...withPost, delivery: { state: 'no-channel', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '无可用频道'])
    mount(item(withPost))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功'])
  })

  it('⑥ 成稿 readyPush.sent 优先于 delivery：显示「成稿成功 · 已推送手机 时刻」，不显示未推送/无可用频道', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...withPost,
      delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' },
      readyPush: { state: 'sent', channel: 'phone', at: '2026-12-13T10:43:55.000Z' }
    }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', expect.stringMatching(/^已推送手机 (\d{2}-\d{2} )?18:43$/)])
    expect(bar().textContent).not.toContain('无可用频道')
    expect(bar().textContent).not.toContain('未推送手机')
  })

  it('⑦ 旧成稿 none+awaiting-send/no-draft/缺 reason 显示未推送手机；none+no-channel 仍无可用频道', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...withPost, delivery: { state: 'none', reason: 'no-channel', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '无可用频道'])
    mount(item({ ...withPost, delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '未推送手机'])
    mount(item({ ...withPost, delivery: { state: 'none', reason: 'no-draft', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '未推送手机'])
    mount(item({ ...withPost, delivery: { state: 'none', channel: 'phone' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '未推送手机'])
  })

  it('⑧ readyPush 优先 + confirm 只追加已发段，不把 confirm 当手机推送', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...withPost,
      delivery: { state: 'sent', channel: 'confirm', at: '2026-12-13T10:44:05.000Z', reason: 'user-confirmed-send' },
      readyPush: { state: 'sent', channel: 'phone', at: '2026-12-13T10:43:55.000Z' }
    }))
    const spans = contentSpans().map((el) => el.textContent)
    expect(spans[0]).toBe('成稿成功')
    expect(spans[1]).toMatch(/^已推送手机 (\d{2}-\d{2} )?18:43$/)
    expect(spans[2]).toBe('已发')
    // confirm + readyPush 缺席：旧成稿点发送后仍如实显示未推送手机，并追加已发段。
    mount(item({
      ...withPost,
      delivery: { state: 'sent', channel: 'confirm', at: '2026-12-13T10:44:05.000Z', reason: 'user-confirmed-send' }
    }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '未推送手机', '已发'])
  })

  it('⑨ readyPush.failed/no-channel/unconfirmed 如实显示（failed 状态条不带原因）', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...withPost, delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' }, readyPush: { state: 'failed', channel: 'phone', at: '2026-12-13T10:43:55.000Z', reason: 'channel-down' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '没推到手机'])
    expect(bar().textContent).not.toContain('channel-down')
    mount(item({ ...withPost, readyPush: { state: 'no-channel', channel: 'phone', at: '2026-12-13T10:43:55.000Z' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '无可用频道'])
    mount(item({ ...withPost, readyPush: { state: 'unconfirmed', channel: 'phone', at: '2026-12-13T10:43:55.000Z' } }))
    expect(contentSpans().map((el) => el.textContent)).toEqual(['成稿成功', '推了手机但没回执'])
  })

  it('⑥ 秒数不进状态条，进发布组「用时」', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...withPost, seconds: 141, delivery: { state: 'sent', channel: 'phone', at: '2026-12-13T06:33:00.000Z' } }))
    expect(bar().textContent).not.toContain('141 秒')
    const text = document.body.textContent ?? ''
    expect(text).toContain('用时')
    expect(text).toContain('141 秒')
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
    mount(item({ kind: 'post-generation', steps, ok: true, seconds: 20, post: { title: '某帖标题', body: '正文第一段。' } }))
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
  it('payload.prep 满卡 → 开工前画卡面 14 行（「逻辑大纲」不在这一块画）', () => {
    registerSnakeHallDetailContent()
    const prep = {
      素材: '某新闻', 问题: '意味着什么', 受众与标的: '宏观', 传导: 'CPI→利率', 关键读数: '18,050 日元 112 美元',
      论证: '不改变仓位', 简报: '无可交易标的', 逻辑大纲: '事实→结论', 钱怎么办: '不加仓', 身份: '持仓读者',
      心情: '观望', 体裁: '观点评论',
      痛点: '怕这轮回撤接不住', 痒点: '想找个不用等的位置', 爽点: '一句话说清该不该接'
    }
    const text = mount(item({
      kind: 'post-generation',
      steps: [{ at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '标题\n\n正文。', ms: 1_000 }],
      prep,
      ok: true,
      seconds: 20
    }))
    // 卡面 14 项逐项上屏；「逻辑大纲」那一项按界面口径不在这块画（⑥ 大纲组画它）。
    for (const [name, value] of Object.entries(prep)) {
      if (name === '逻辑大纲') continue
      expect(text, `「${name}」没上屏`).toContain(value)
    }
    /**
     * 现网缺陷的反向判据（2026-12-14）：12 项的**项名必须与 canonical 名单逐字对齐**。
     * 早先页面用「要答的问题／受众／观点／读者的钱怎么办」另一套名字，而 payload 的键是
     * canonical 那套 → 问题／受众与标的／简报／钱怎么办 四行永远显示「未记录」。
     * 这里只数开工前那 12 行（按项名认行），它们一行都不许是「未记录」。
     */
    const dialog = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)
    // 只在「开工前」那一组里数（回执组也有「身份」这个项名，别把两组的行混起来数）。
    const prepHeader = [...(dialog?.querySelectorAll('.ant-collapse-header') ?? [])].find((node) => (node.textContent ?? '').startsWith('开工前'))
    const prepBody = prepHeader?.closest('.ant-collapse-item')?.querySelector('.collapsible-group__body')
    // 组里就是那 12 行（顺序固定），一行都不许是「未记录」。
    const rows = [...(prepBody?.querySelectorAll('.post-run__kv') ?? [])]
    expect(rows, '开工前应有 14 行').toHaveLength(14)
    for (const row of rows) {
      expect(row.querySelector('.post-run__unrec'), `「${row.querySelector('.post-run__k')?.textContent ?? ''}」被误报成未记录`).toBeNull()
    }
  })

  it('契约 reviews.draft → 审正文那一行写「发 · 理由」与改稿轮次', () => {
    registerSnakeHallDetailContent()
    const ok = mount(item({
      kind: 'post-generation',
      schema: 2,
      steps: [],
      reviews: { draft: { verdict: '发', reason: '三点齐', rounds: '2' } },
      ok: true,
      seconds: 9
    }))
    expect(ok).toContain('发 · 三点齐')
    expect(ok).toContain('2')
  })
})

describe('十一棒定稿（2026-12-14 界面设计规格）批 1', () => {
  const step = (index: number, actor: string, name: string, data: string, at = '2026-12-13T10:43:30.000Z', ms = 1_000) => ({ at, actor, name, data, ms, index })

  const full = {
    kind: 'post-generation',
    steps: [
      step(0, '巳蛇 · 新闻编辑部', '初判', '初判：能。要看：ETF 净流入与资金费率。版面：深度'),
      step(1, '苍鳞 · 素材', '素材', '素材标题：某新闻\n原文引句：一句话\n读数明细：−1.2 亿'),
      step(2, '墨鳞 · 深度', '三候选', '候选一：观点 A\n候选二：观点 B\n候选三：观点 C'),
      step(3, '巳蛇 · 新闻编辑部', '选观点', '选第 2 条。理由：最硬'),
      step(4, '墨鳞 · 深度', '开工卡', '素材：某新闻\n问题：意味着什么\n受众与标的：宏观\n传导：ETF→价格\n关键读数：−1.2 亿\n论证：资金流出\n简报：偏空\n逻辑大纲：事实→结论\n钱怎么办：不加仓\n身份：持仓读者\n心情：观望\n体裁：观点评论'),
      step(5, '墨鳞 · 深度', '逻辑大纲', '① 判断：偏空\n② 数据：−1.2 亿\n③ 换算：约 3%\n④ 行动：不加仓\n⑤ 成本：滑点\n⑥ 情绪：观望\n三拍：落 断 收\n五段：事实 判断 预判'),
      step(6, '巳蛇 · 新闻编辑部', '审卡与大纲', '结论：过。理由：逐项都有结论'),
      step(7, '墨鳞 · 深度', '正文', '【正文】正文第一段。'),
      step(8, '巳蛇 · 新闻编辑部', '审正文', '结论：发。理由：三点齐'),
      step(9, '墨鳞 · 深度', '标题', '标题：某帖标题'),
      step(10, '巳蛇 · 新闻编辑部', '审标题', '结论：过。标题不变')
    ],
    post: { title: '某帖标题', body: '正文第一段。' },
    members: ['巳蛇 · 新闻编辑部', '苍鳞 · 素材', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'],
    handover: '巳蛇 · 新闻编辑部 → 苍鳞 · 素材 → 墨鳞 · 深度',
    news: { itemId: 'item-x', title: '某新闻', url: 'https://example.com/a', publishedAt: '2026-12-13T09:00:00.000Z' },
    prep: {
      素材: '某新闻', 问题: '意味着什么', 受众与标的: '宏观', 传导: 'ETF→价格', 关键读数: '−1.2 亿',
      论证: '资金流出', 简报: '偏空', 逻辑大纲: '事实→结论', 钱怎么办: '不加仓', 身份: '持仓读者', 心情: '观望', 体裁: '观点评论'
    },
    judgement: { state: 'ok', text: '申猴判读原文', fallback: false },
    delivery: { state: 'sent', at: '2026-12-13T10:44:00.000Z' },
    ok: true,
    detail: '通过',
    seconds: 30
  }

  const headers = (): string[] => [...document.body.querySelectorAll('.ant-collapse-header')].map((node) => node.textContent ?? '')

  it('八块按阅读顺序：过程 → 判断 → 素材 → 开工前 → 大纲 → 审稿 → 发布（失败四件不出现）', () => {
    registerSnakeHallDetailContent()
    mount(item(full))
    const labels = ['过程', '判断', '素材', '开工前', '大纲', '审稿', '发布']
    const found = labels.map((label) => headers().findIndex((text) => text.startsWith(label)))
    expect(found.every((index) => index >= 0), `缺组：${labels.filter((_, i) => found[i]! < 0).join('、')}`).toBe(true)
    expect(found, '组的先后顺序就是阅读顺序').toEqual([...found].sort((a, b) => a - b))
    expect(headers().some((text) => text.startsWith('失败四件'))).toBe(false)
  })

  it('角色名只认真名：写手占位与裸键都落「未知角色」，屏幕不出现本单写手／zodiac-', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...full,
      steps: [
        step(0, '本单写手', '初判', '初判：能'),
        step(7, 'zodiac-snake', '正文', '【正文】正文第一段。'),
        step(9, '墨鳞 · 深度', '标题', '标题：某帖标题')
      ]
    }))
    expect(text).not.toContain('本单写手')
    expect(text).not.toContain('zodiac-')
    expect(text).toContain('未知角色')
    expect(text).toContain('墨鳞 · 深度')
  })

  it('已登记的角色名即使不在本单成员里也显示真名（不落「未知角色」）', () => {
    // 界面设计 2026-12-18 复签时点的判据：`allAgentRoles` 换 `isPostAgentName` 必须等价——
    // 名字在装配期注入的名册里就算真名，members 只是第一档。
    expect(actorDisplayOf('墨鳞 · 观点评论', [], (key) => (key === POST_RUN_TEXT.actorUnknown ? '未知角色' : key)))
      .toBe('墨鳞 · 观点评论')
    expect(actorDisplayOf('陌路人 · 无', [], (key) => (key === POST_RUN_TEXT.actorUnknown ? '未知角色' : key)))
      .toBe('未知角色')
  })

  it('老数据同一 index 出现两行：不再拼「第 N 次」后缀（计数只来自 submissions）', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...full,
      steps: [step(7, '墨鳞 · 深度', '正文', '【正文】第一版。'), step(7, '墨鳞 · 深度', '正文', '【正文】第二版。')]
    }))
    // 运行时一步一槽、重交只覆盖同一槽，重复行基本不会出现；这个后缀是死代码，已删。
    expect(text).not.toContain('正文 · 第 2 次')
    expect(text).toContain('第一版')
  })

  it('审稿三行分开：审卡与大纲／审正文／审标题，各带自己的结论', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...full,
      schema: 2,
      reviews: {
        card: { verdict: '过', reason: '逐项都有结论', rounds: '0' },
        draft: { verdict: '发', reason: '三点齐', rounds: '1' },
        title: { verdict: '过', reason: '标题不变', rounds: '0' }
      }
    }))
    for (const label of ['审卡与大纲', '审正文', '审标题']) expect(text).toContain(label)
    expect(text).toContain('过 · 逐项都有结论')
    expect(text).toContain('发 · 三点齐')
    expect(text).toContain('过 · 标题不变')
    expect(text).toContain('第 1 轮')
  })

  it('§9.32 新 9 棒：reviews.final 只显示一行「终审」及其结论（旧三行不再出现）', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...full,
      schema: 3,
      steps: [],
      reviews: { final: { verdict: '过', reason: '事实数字来源逻辑身份合规六段齐、标题成品', rounds: '1' } }
    }))
    expect(text).toContain('终审')
    expect(text).toContain('过 · 事实数字来源逻辑身份合规六段齐、标题成品')
    expect(text).not.toContain('审卡与大纲')
    expect(text).not.toContain('审正文')
    expect(text).not.toContain('审标题')
  })

  it('组框始终在：空单七组齐全；老行整组空画「字段未落」，新行整组空画「暂无记录」', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({ kind: 'post-generation', steps: [], ok: false, detail: '', seconds: 0 }))
    for (const label of ['过程', '判断', '素材', '开工前', '大纲', '审稿', '发布']) {
      expect(headers().some((header) => header.startsWith(label)), `空单缺组：${label}`).toBe(true)
    }
    // 老行没有 schema：空组是「字段未落」，不是「暂无记录」（两种缺态不许混）。
    expect(text).toContain('库里没有这个字段')
    expect(text).not.toContain('失败四件')

    // 新行（schema:2）整组空：一行「暂无记录」。
    const fresh = mount(item({ kind: 'post-generation', schema: 2, steps: [], post: { title: '某帖', body: '正文' }, receipt: null, ok: true, detail: '通过', seconds: 3 }))
    expect(fresh).toContain('暂无记录')
    expect(fresh).not.toContain('库里没有这个字段')
  })

  it('判读读不到：块级说明＋原因原文，页面上没有可点的「重试」', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...full,
      steps: [step(0, '巳蛇 · 新闻编辑部', '初判', '初判：能')],
      judgement: { state: 'unavailable', message: '取判读时网络超时' }
    }))
    expect(text).toContain('这份判读没读到')
    expect(text).toContain('取判读时网络超时')
    expect(text).not.toContain('重试')
  })
})

describe('界面设计复签三条（2026-12-14，674124244 不签）', () => {
  const step = (index: number, actor: string, name: string, data: string, at = '2026-12-13T10:43:30.000Z', ms = 1_000) => ({ at, actor, name, data, ms, index })

  it('① 过程行回到 5 格：「第 N 次」并进步骤名那一格，不再多一个 span', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      kind: 'post-generation',
      steps: [
        step(7, '青鳞 · 快讯', '正文', '第一版'),
        step(7, '青鳞 · 快讯', '正文', '第二版'),
        step(9, '青鳞 · 快讯', '标题', '标题：某帖标题')
      ],
      members: ['青鳞 · 快讯'],
      ok: true,
      seconds: 10
    }))
    const rows = [...document.body.querySelectorAll('.post-run__tl-row')]
    expect(rows.length).toBe(3)
    for (const row of rows) {
      const spans = [...row.children].filter((node) => node.tagName === 'SPAN')
      // `.post-run__tl-row` 的列是 40px 64px minmax(0,1fr) auto 44px 五列；多一个 span 就整页错位。
      expect(spans, `过程行多了一格：${row.textContent ?? ''}`).toHaveLength(5)
    }
    expect(text).not.toContain('正文 · 第 2 次')
  })

  it('② 素材「来源与链接」只显示 url；itemId 这类内部标识不上屏', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      kind: 'post-generation',
      steps: [],
      news: { itemId: 'item-binance-square-news:398483682207362', title: '某新闻', url: 'https://example.com/a' },
      ok: true,
      seconds: 9
    }))
    expect(text).toContain('https://example.com/a')
    expect(text, '素材 id 不是读者要看的东西').not.toContain('item-binance-square-news')
    const noUrl = mount(item({
      kind: 'post-generation',
      steps: [],
      news: { itemId: 'item-x', title: '某新闻' },
      ok: true,
      seconds: 9
    }))
    expect(noUrl).not.toContain('item-x')
    expect(noUrl).toContain('未记录')
  })

  it('③ 判「不能出」的单：状态条写「本次不写」，不许顶上写着「成稿成功」', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      kind: 'post-generation',
      steps: [step(0, '巳蛇 · 新闻编辑部', '初判', '初判：不写：素材没取到')],
      members: ['巳蛇 · 新闻编辑部'],
      ok: false,
      detail: '不写：素材没取到',
      seconds: 3
    }, 'refused'))
    const first = document.body.querySelector('.post-run__status')?.querySelector('span')
    expect(first?.textContent).toBe('本次不写')
    expect(text).not.toContain('成稿成功')
    expect(text).toContain('素材没取到')
  })
})

describe('契约 schema:2 —— 只读结构化字段，不按步骤序号抓内容（2026-12-14）', () => {
  const groupText = (label: string): string => {
    const header = [...document.body.querySelectorAll('.ant-collapse-header')].find((node) => (node.textContent ?? '').startsWith(label))
    const item = header?.closest('.ant-collapse-item')
    return item?.querySelector('.collapsible-group__body')?.textContent ?? ''
  }
  const stepsOf = (entries: readonly (readonly [number, string, string])[]) =>
    entries.map(([index, name, data]) => ({ at: '2026-12-13T10:43:30.000Z', actor: '墨鳞 · 深度', name, data, ms: 1_000, index }))

  const contract = {
    kind: 'post-generation',
    schema: 2,
    post: { title: '某帖标题', body: '正文第一段。' },
    plan: { form: 'opinion-comment', writer: '墨鳞 · 深度', defaulted: false },
    materialSheet: {
      事实句: '事实一句', 原文引句: '引句一句', 读数明细: '−1.2 亿', 来源与链接: 'https://example.com/a',
      发布时间: '2026-12-13T09:00:00.000Z', 传导: 'ETF→价格', 失效条件: '净流入转正'
    },
    prep: {
      素材: '某新闻', 问题: '意味着什么', 受众与标的: '宏观', 传导: 'ETF→价格', 关键读数: '−1.2 亿',
      论证: '资金流出', 简报: '偏空', 逻辑大纲: '事实→结论', 钱怎么办: '不加仓', 身份: '持仓读者', 心情: '观望', 体裁: '观点评论'
    },
    outline: { 判断: '偏空', 数据: '−1.2 亿', 换算: '约 3%', 行动: '不加仓', 成本与门槛: '滑点', 情绪落点: '观望' },
    reviews: {
      card: { verdict: '过', reason: '逐项都有结论', rounds: '0' },
      draft: { verdict: '发', reason: '三点齐', rounds: '1' },
      title: { verdict: '过', reason: '标题不变', rounds: '0' }
    },
    members: ['巳蛇 · 新闻编辑部', '墨鳞 · 深度'],
    ok: true,
    detail: '通过',
    seconds: 30
  }

  it('开工卡／大纲／审稿都只读契约字段：步骤序号乱了也不串（正文进不了大纲）', () => {
    registerSnakeHallDetailContent()
    // 故意把正文那一棒放进第 5 位（旧实现会把正文当「大纲第 5 段」）。
    mount(item({
      ...contract,
      steps: stepsOf([
        [0, '初判', '初判：能。版面：深度'],
        [1, '素材', '素材单原文'],
        [4, '开工卡', '开工卡原文'],
        [5, '正文', '这是正文，不该出现在大纲里'],
        [8, '审正文', '这是审正文原文，不该出现在审稿行']
      ])
    }))
    const prep = groupText('开工前')
    expect(prep).toContain('意味着什么')
    const outline = groupText('大纲')
    expect(outline).toContain('偏空')
    expect(outline).toContain('约 3%')
    expect(outline, '正文不许被当成大纲内容').not.toContain('这是正文')
    const review = groupText('审稿')
    expect(review).toContain('三点齐')
    expect(review, '审稿只读 reviews，不读步骤原文').not.toContain('这是审正文原文')
  })

  it('plan：体裁与写手读契约；按默认要写清「初判没定体裁，按默认走」', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...contract, plan: { form: 'opinion-comment', writer: '青鳞 · 快讯', defaulted: true } }))
    const text = groupText('判断')
    expect(text).toContain('观点评论')
    expect(text).toContain('青鳞 · 快讯')
    expect(text).toContain('（按默认）')
    // 「初判没定体裁，按默认走」是说明句：按稿只许进 ⓘ（`helpTrigger`），不再占正文一行。
    // 断三件：正文里没有、那颗 ⓘ 在、句子仍在浮层里（没被删掉）。
    expect(text).not.toContain('初判没定体裁，按默认走')
    const judgementBody = [...document.body.querySelectorAll('.ant-collapse-header')]
      .find((node) => (node.textContent ?? '').startsWith('判断'))?.closest('.ant-collapse-item')
      ?.querySelector('.collapsible-group__body')
    // 句子在 ⓘ 的可访问名/浮层里，`textContent` 读不到——按 innerHTML 看那颗按钮在不在。
    expect(judgementBody?.innerHTML ?? '').toContain('查看说明')
    expect(text, '旧三档词不许当体裁上屏').not.toMatch(/体裁\s*(快讯|深度|盘口)/u)
  })

  it('素材七项读 materialSheet；某个键是 null 就画中性「这一单没记」', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...contract, materialSheet: { ...contract.materialSheet, 失效条件: null } }))
    const text = groupText('素材')
    expect(text).toContain('引句一句')
    expect(text).toContain('−1.2 亿')
    expect(text).toContain('ETF→价格')
    expect(text).toContain('这一单没记')
  })

  it('三种缺态分开：老行（无 schema）画「库里没有这个字段」；新行 null 画「这一单没记」', () => {
    registerSnakeHallDetailContent()
    // 老行：没有 schema、没有结构化字段。
    mount(item({ kind: 'post-generation', steps: [], post: { title: '旧标题', body: '旧正文' }, ok: true, seconds: 9 }))
    expect(groupText('开工前')).toContain('库里没有这个字段')
    expect(groupText('大纲')).toContain('库里没有这个字段')

    // 新行：schema 2，但这一单 prep／outline 没写。
    mount(item({ ...contract, prep: null, outline: null, materialSheet: null }))
    const prep = groupText('开工前')
    expect(prep).toContain('这一单没记')
    expect(prep).not.toContain('库里没有这个字段')
  })
})

describe('界面设计复签四条（2026-12-14，98b78992a 不签）', () => {
  const groupText = (label: string): string => {
    const header = [...document.body.querySelectorAll('.ant-collapse-header')].find((node) => (node.textContent ?? '').startsWith(label))
    const item = header?.closest('.ant-collapse-item')
    return item?.querySelector('.collapsible-group__body')?.textContent ?? ''
  }
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。' },
    members: ['巳蛇 · 新闻编辑部'],
    ok: true, detail: '通过', seconds: 9
  }

  it('体裁字段：新行读 plan.form；老行 plan.style（快讯／深度／盘口）经映射一律「观点评论」', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false } }))
    expect(groupText('判断')).toContain('观点评论')
    expect(groupText('判断')).not.toContain('快讯')

    // 老行形态：只有 plan.style。
    mount(item({ ...base, schema: undefined, plan: { style: '深度', writer: '墨鳞 · 观点评论', defaulted: false } as never }))
    const old = groupText('判断')
    expect(old).toContain('观点评论')
    for (const legacy of ['快讯', '深度', '盘口']) expect(old, `旧体裁词上屏了：${legacy}`).not.toContain(legacy)
  })

  it('plan 整个缺失：体裁位画「观点评论（按默认）」，不画未记录', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, plan: null }))
    const text = groupText('判断')
    expect(text).toContain('观点评论')
    expect(text).toContain('（按默认）')
    expect(text).not.toContain('未记录')
  })

  it('初判只认 index === 0：老行没有 0 号棒时不拿别的棒凑', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      steps: [{ at: '2026-12-13T10:43:30.000Z', actor: '蛇', name: '正文', data: '这是正文，不是初判', ms: 1_000 }]
    }))
    const text = groupText('判断')
    expect(text).not.toContain('这是正文')
  })

  it('三组全空（键全在但是 null）：组内一行「暂无记录」，不铺一排未记录', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      materialSheet: { 事实句: null, 原文引句: null, 读数明细: null, 来源与链接: null, 发布时间: null, 传导: null, 失效条件: null },
      outline: { 判断: null, 数据: null, 换算: null, 行动: null, '成本与门槛': null, 情绪落点: null },
      reviews: { card: { verdict: null, reason: null, rounds: null }, draft: { verdict: null, reason: null, rounds: null }, title: { verdict: null, reason: null, rounds: null } },
      prep: null
    }))
    for (const label of ['大纲', '审稿']) {
      expect(groupText(label), `${label} 组没画成空态`).toContain('暂无记录')
      expect(groupText(label).match(/未记录/g)?.length ?? 0, `${label} 组铺了一排未记录`).toBe(0)
    }
  })

  it('发布：没有投递记录就不写渠道；失败四件的步骤码翻成人话', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base }))
    expect(groupText('发布')).toContain('未记录')
    expect(document.body.textContent ?? '').not.toContain('手机（测试链路）')

    mount(item({ ...base, ok: false, fail: { step: 'preparing' } }, 'failed'))
    const failText = groupText('失败四件')
    expect(failText).toContain('未知步骤')
    expect(failText).not.toContain('preparing')
  })
})

describe('投递契约形状（2026-12-14 bfdfa5647）：{state, channel, at}', () => {
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。' },
    ok: true, detail: '通过', seconds: 9
  }
  const rowValue = (label: string): string => {
    const row = [...document.body.querySelectorAll('.post-run__kv')].find((node) => node.querySelector('.post-run__k')?.textContent === label)
    return row?.querySelector('.post-run__v')?.textContent ?? ''
  }

  it('渠道读稳定 key phone 翻成「手机」，不再写「手机（测试链路）」', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, delivery: { state: 'sent', channel: 'phone', at: '2026-12-13T10:44:00.000Z' } }))
    expect(rowValue('渠道')).toBe('手机')
    expect(rowValue('手机')).toBe('已推送手机')
    expect(document.body.textContent ?? '').not.toContain('手机（测试链路）')
  })

  it('没有投递记录：渠道、时刻、手机三行都「未记录」，不画已送达', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base }))
    expect(rowValue('渠道')).toBe('未记录')
    expect(rowValue('时刻')).toBe('未记录')
    expect(rowValue('手机')).toBe('未记录')
    expect(document.body.textContent ?? '').not.toContain('已送达')
  })

  it('失败单：状态与原因分开读（state=failed、reason 原样）', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, delivery: { state: 'failed', channel: 'phone', reason: 'channel-down', at: null } }, 'failed'))
    expect(rowValue('手机')).toBe('没推到手机（channel-down）')
    expect(rowValue('时刻')).toBe('未记录')
  })

  it('手机行与状态条同表：readyPush 优先，旧成稿未推送/无通道按词表，confirm 不当手机推送', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' }, readyPush: { state: 'sent', channel: 'phone', at: '2026-12-13T10:43:55.000Z' } }))
    expect(rowValue('手机')).toBe('已推送手机')
    expect(document.body.textContent ?? '').not.toContain('无可用频道')
    expect(document.body.textContent ?? '').not.toContain('未推送手机')
    mount(item({ ...base, delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' }, readyPush: { state: 'failed', channel: 'phone', at: '2026-12-13T10:43:55.000Z', reason: 'channel-down' } }))
    expect(rowValue('手机')).toBe('没推到手机（channel-down）')
    mount(item({ ...base, delivery: { state: 'none', reason: 'no-channel', channel: 'phone' } }))
    expect(rowValue('手机')).toBe('无可用频道')
    mount(item({ ...base, delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone' } }))
    expect(rowValue('手机')).toBe('未推送手机')
    mount(item({ ...base, delivery: { state: 'none', channel: 'phone' } }))
    expect(rowValue('手机')).toBe('未推送手机')
    mount(item({ ...base, delivery: { state: 'sent', channel: 'confirm', at: '2026-12-13T10:44:05.000Z', reason: 'user-confirmed-send' }, readyPush: { state: 'sent', channel: 'phone', at: '2026-12-13T10:43:55.000Z' } }))
    expect(rowValue('手机')).toBe('已推送手机')
    mount(item({ ...base, delivery: { state: 'sent', channel: 'confirm', at: '2026-12-13T10:44:05.000Z', reason: 'user-confirmed-send' } }))
    expect(rowValue('手机')).toBe('未推送手机')
  })
})

describe('过程行：只留四样 + 「交过 N 次」，不再铺旧版清单（用户 2026-12-14）', () => {
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。' },
    members: ['墨鳞 · 观点评论'],
    ok: true, detail: '通过', seconds: 20
  }
  const step = (subs: readonly { who: string; at: string; content: string }[], data = '当前版正文') => ({
    at: '2026-12-13T13:52:00.000Z', actor: '墨鳞 · 观点评论', name: '正文', data, ms: 1_000, index: 7,
    submissions: subs.map((sub) => ({ ...sub, round: null }))
  })
  const tlText = (): string => [...document.body.querySelectorAll('.post-run__tl-row')].map((row) => row.textContent ?? '').join('|')

  it('交过 3 次：过程行写「交过 3 次」，整页不再出现「重交记录」与旧版清单', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({
      ...base,
      steps: [step([
        { who: '墨鳞 · 观点评论', at: '2026-12-13T13:41:00.000Z', content: '第一版正文两个字' },
        { who: '墨鳞 · 观点评论', at: '2026-12-13T13:47:00.000Z', content: '第二版正文' },
        { who: '墨鳞 · 观点评论', at: '2026-12-13T13:52:00.000Z', content: '当前版正文' }
      ])]
    }))
    expect(tlText(), '次数要写成看得懂的话').toContain('交过 3 次')
    expect(text, '重交记录那块已撤').not.toContain('重交记录')
    expect(text).not.toContain('第一版正文')
    expect(text).not.toContain('第二版正文')
    expect(text).toContain('当前版正文')
  })

  it('只交过一次：不画「交过 1 次」，也没有旧版清单', () => {
    registerSnakeHallDetailContent()
    const text = mount(item({ ...base, steps: [step([{ who: '墨鳞 · 观点评论', at: '2026-12-13T13:52:00.000Z', content: '当前版正文' }])] }))
    expect(tlText()).not.toContain('交过 1 次')
    expect(text).not.toContain('重交记录')
  })

  it('过程行只画四样：时间 / 谁 / 内容第一行截断 / 耗时，不铺原文', () => {
    registerSnakeHallDetailContent()
    const long = `这一句是第一行而且足够长，长到必须被截断才符合四样的要求，后面的内容都不该上屏。\n第二行也不该出现。`
    mount(item({ ...base, steps: [step([], long)] }))
    const row = document.body.querySelector('.post-run__tl-row')!
    const spans = [...row.children].filter((node) => node.tagName === 'SPAN')
    expect(spans, '五列网格不许变').toHaveLength(5)
    const text = row.textContent ?? ''
    expect(text).toContain('21:52')
    expect(text).toContain('墨鳞 · 观点评论')
    expect(text).toContain('1 秒')
    expect(text).toContain('…')
    expect(text, '第二行绝不出现').not.toContain('第二行也不该出现')
    expect(row.querySelector('.post-run__tl-what')?.textContent ?? '').toMatch(/…$/u)
  })
})

describe('模板占位符不许漏到屏上（2026-12-14 真机：{count} 字／{n} 次／{count} 秒）', () => {
  it('解析器只认键、不吃参数时，页面自己填参数：屏上无占位符，数字是真的', () => {
    registerSnakeHallDetailContent()
    // 模拟生产：第二个参数被忽略，原样返回模板。
    const noParams = (key: string): string => LABELS[key] ?? key
    const text = mount(item({
      kind: 'post-generation', schema: 2,
      post: { title: '某帖标题', body: '正文第一段。' },
      ok: true, detail: '通过', seconds: 20,
      delivery: { state: 'sent', channel: 'phone', at: '2026-12-13T10:44:00.000Z' },
      reviews: { draft: { verdict: '发', reason: '三点齐', rounds: '2' } },
      steps: [{
        at: '2026-12-13T13:52:00.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '当前版正文', ms: 1_000, index: 7,
        submissions: [
          { who: '墨鳞 · 观点评论', at: '2026-12-13T13:41:00.000Z', content: '第一版正文八个字', round: null },
          { who: '墨鳞 · 观点评论', at: '2026-12-13T13:52:00.000Z', content: '当前版正文', round: null }
        ]
      }]
    }), noParams)
    // 任何 `{标识符}` 形态都不许上屏。
    expect(text, '模板占位符漏到屏上了').not.toMatch(/\{[a-zA-Z_][\w]*\}/u)
    expect(text).toContain('20 秒')
    expect(text).toContain('第 2 轮')
    expect(text).toContain('交过 2 次')
    expect(text).toContain('交过 2 次')
  })
})

describe('生成帖子取最新版本、与殿行同一投影（2026-12-14 用户截图：头「进行中」、殿行「失败」）', () => {
  const rev = (revision: number, seq: number, status: string) => ({
    seq, workKey: 'postgen:某帖@2026-12-13T20:45:10.584Z', revision,
    actorKey: 'zodiac-snake' as never, moduleId: 'news', eventKind: 'ai-action' as never,
    status: status as never,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈某帖〉的帖子' },
    occurredAt: '2026-12-13T20:55:10.000Z', recordedAt: '2026-12-13T20:55:10.000Z',
    bodyState: 'ok' as never, detailRef: {},
    payload: { kind: 'post-generation', schema: 2, post: { title: '某帖标题', body: '正文' }, ok: status === 'succeeded', detail: '' }
  })
  const multi = (statuses: readonly [string, string]): WorkLogDetail => ({
    workKey: 'postgen:某帖@2026-12-13T20:45:10.584Z',
    bodyState: 'ok' as never,
    items: [rev(12, 1856, statuses[0]), rev(14, 1858, statuses[1])] as never
  })
  it('内容页画的是最新一版（14 版 failed 的稿）：头药丸在壳按平台 verdict 显示', () => {
    registerSnakeHallDetailContent()
    const text = mount(multi(['running', 'failed']), (key: string) => key)
    // 两版都有成品 → 内容页状态条走稿轴「成稿成功」，不再读工作记录状态。
    expect(text).toContain('.ok')
    expect(text).not.toContain('.running')
  })
})

describe('正文块标题（2026-12-14 用户：标题生成了却没显示）', () => {
  it('payload.post.title 有值就画那一行；为空时画缺态，正文照常显示', () => {
    registerSnakeHallDetailContent()
    mount(item({ kind: 'post-generation', schema: 2, post: { title: '某帖标题', body: '正文第一段。' }, ok: true, seconds: 9 }))
    expect(document.body.querySelector('.post-run__post-title')?.textContent).toBe('某帖标题')

    mount(item({ kind: 'post-generation', schema: 2, post: { title: '', body: '正文第一段。' }, ok: true, seconds: 9 }))
    expect(document.body.querySelector('.post-run__post-title')).toBeNull()
    const body = document.body.querySelector('.post-run__post-body')?.textContent ?? ''
    expect(body).toBe('正文第一段。')
    expect(document.body.textContent ?? '').toContain('这一单没记')
  })
})

describe('界面设计补的两处（2026-12-14，签字后一并收）', () => {
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。' },
    members: ['墨鳞 · 观点评论'], ok: true, detail: '通过', seconds: 20
  }

  it('过程行：首行不以【xx】开头时补步骤名前缀（不再只活 title 属性里）', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      steps: [
        { at: '2026-12-13T10:43:40.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '这一行没有标记，但读者要知道是哪一棒', ms: 1_000, index: 7 },
        { at: '2026-12-13T10:43:50.000Z', actor: '苍鳞 · 素材', name: '素材单', data: '【素材单】已交素材单，七项如下', ms: 2_000, index: 1 }
      ]
    }))
    const cells = [...document.body.querySelectorAll('.post-run__tl-what')].map((node) => node.textContent ?? '')
    expect(cells[0]).toContain('正文 · ')
    expect(cells[0]).toContain('这一行没有标记')
    // 首行自带【标记】的不重复写步骤名。
    expect(cells[1]).not.toContain('素材单 · ')
    expect(cells[1]).toMatch(/^【素材单】/u)
  })

  it('审稿行：判决词只在带边界时才算重复（「过程太长…」不剥）', () => {
    registerSnakeHallDetailContent()
    // 判定「过」、理由从头就是「过…」但那是别的话：判决词必须留着。
    mount(item({ ...base, reviews: { draft: { verdict: '过', reason: '过程太长，第三段要砍' } } }))
    const text = document.body.textContent ?? ''
    expect(text, '判决词被误剥了').toContain('过 · 过程太长，第三段要砍')
  })

  it('审稿行：reason 已含 verdict 时不重复（过 · 过（第 2 次审）→ 过（第 2 次审））', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      reviews: { draft: { verdict: '过', reason: '过（第 2 次审）', rounds: '2' } }
    }))
    const text = document.body.textContent ?? ''
    expect(text).toContain('过（第 2 次审）')
    expect(text, '不许出现重复的「过 · 过」').not.toContain('过 · 过')
  })
})

describe('过程行的「谁」列要放得下全长角色名（用户 2026-12-14：名字区域长一点）', () => {
  it('第二列 >= 96px 且名字不折行（超出省略），其余四列不动', () => {
    const css = readFileSync(join(__dirname, 'postRunDetail.css'), 'utf8')
    const row = /\.post-run__tl-row\s*\{[^}]*grid-template-columns:\s*([^;]+);/u.exec(css)?.[1] ?? ''
    // 五列：40px 固定 / 「谁」固定 px / 内容 minmax(0,1fr) / 次数 auto / 44px 固定。
    const columns = row.trim()
    expect(columns, '仍是五列').toMatch(/^40px\s+\d+px\s+minmax\(0,\s*1fr\)\s+auto\s+44px$/u)
    const who = Number.parseInt(columns.split(/\s+/u)[1] ?? '', 10)
    expect(Number.isFinite(who), `第二列应是固定 px：${columns}`).toBe(true)
    expect(who, `「谁」列 ${who}px 放不下「巳蛇 · 新闻编辑部」`).toBeGreaterThanOrEqual(96)
    // 名字再长也不折行，超出省略（折行就是用户截图里那两行）。
    const whoRule = /\.post-run__tl-who\s*\{[^}]*\}/u.exec(css)?.[0] ?? ''
    expect(whoRule).toContain('white-space: nowrap')
    expect(whoRule).toContain('text-overflow: ellipsis')
  })
})

describe('⑧ 回执（契约 payload.receipt，2026-12-14 架构师 §4.2）', () => {
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。', source: 'structured' },
    ok: true, detail: '通过', seconds: 20
  }
  const groupText = (label: string): string => {
    const header = [...document.body.querySelectorAll('.ant-collapse-header')].find((node) => (node.textContent ?? '').startsWith(label))
    const item = header?.closest('.ant-collapse-item')
    return item?.querySelector('.collapsible-group__body')?.textContent ?? ''
  }
  const receipt = { 爆点: '法院按下暂停键', 判断: '钱短期拿不回', 依据: '清算人不受理索赔', 反证: '若清算人改变态度', 失效条件: '6 日调查结果', 身份: '位在 BitMart 里的读者' }

  it('放在 ⑦ 审稿之后、发布之前；六行定长、值原文、多行不截断', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, receipt: { ...receipt, 依据: '第一行依据\n第二行依据' } }))
    const labels = [...document.body.querySelectorAll('.ant-collapse-header')].map((node) => (node.textContent ?? '').replace(/\d+$/u, ''))
    const review = labels.indexOf('审稿')
    const receiptAt = labels.indexOf('回执')
    const deliver = labels.indexOf('发布')
    expect(receiptAt).toBeGreaterThan(review)
    expect(deliver).toBeGreaterThan(receiptAt)
    const text = groupText('回执')
    for (const value of [receipt.爆点, receipt.判断, receipt.反证, receipt.失效条件, receipt.身份]) expect(text).toContain(value)
    expect(text).toContain('第一行依据')
    expect(text).toContain('第二行依据')
  })

  it('三种缺态分开：整块 null → 一行「暂无记录」；六键全 null → 逐行「这一单没记」；老行没有这个键 → 字段未落', () => {
    registerSnakeHallDetailContent()
    mount(item({ ...base, receipt: null }))
    expect(groupText('回执')).toContain('暂无记录')

    mount(item({ ...base, receipt: { 爆点: null, 判断: null, 依据: null, 反证: null, 失效条件: null, 身份: null } }))
    const blank = groupText('回执')
    expect(blank.match(/这一单没记/gu)?.length ?? 0).toBe(6)
    expect(blank).not.toContain('库里没有这个字段')

    mount(item({ ...base, receipt: undefined }))
    expect(groupText('回执')).toContain('库里没有这个字段')
  })

  it('成品分档只看正文块本身：新行正文空 → 「这一单没记」；老行没有 post → 「字段未落」', () => {
    registerSnakeHallDetailContent()
    // 断言必须圈在正文块里：开工前／回执那几组本来就会输出同样两句话（上一版就是这么假绿的）。
    const postBlockText = (): string => [...document.body.querySelectorAll('[role="dialog"]')].at(-1)?.querySelector('.post-run__post')?.textContent ?? ''

    mount(item({ ...base, post: { title: '标题在、正文空', body: '', source: 'structured' }, receipt: null }))
    const fresh = postBlockText()
    expect(fresh, '正文空要画缺态，不能是一格空白').toContain('这一单没记')
    expect(fresh, '新行不该说「库里没有这个字段」').not.toContain('库里没有这个字段')

    // 老行（没有 post 键）：这一单别处有记录（时间线在），所以正文块要画「字段未落」而不是整单一句。
    mount(item({
      kind: 'post-generation',
      receipt: null,
      ok: true, detail: '通过', seconds: 9,
      steps: [{ at: '2026-12-13T10:43:40.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '交过别的', ms: 1_000, index: 7 }]
    }))
    const old = postBlockText()
    expect(old, '老行没有 post 键要画字段未落').toContain('库里没有这个字段')
  })

  it('「数据未上报」只留给整单全空：有稿件但正文空、或时间线还在，都不许出现这句', () => {
    registerSnakeHallDetailContent()
    const pageText = (): string => [...document.body.querySelectorAll('[role="dialog"]')].at(-1)?.textContent ?? ''
    mount(item({ ...base, post: { title: '有标题没正文', body: '', source: 'structured' }, receipt: null }))
    expect(pageText()).not.toContain('数据未上报')

    mount(item({
      ...base,
      post: { title: '', body: '', source: 'structured' },
      receipt: null,
      steps: [{ at: '2026-12-13T10:43:40.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '交了别的', ms: 1_000, index: 7 }]
    }))
    expect(pageText(), '时间线还在就不是整单全空').not.toContain('数据未上报')
  })
})

describe('开工前多了「痛点／痒点／爽点」（用户 2026-12-15「开工吧」）', () => {
  const base = {
    kind: 'post-generation', schema: 2,
    post: { title: '某帖标题', body: '正文第一段。', source: 'structured' },
    receipt: null, ok: true, detail: '通过', seconds: 20
  }
  const prepRowsText = (): readonly string[] => {
    const header = [...document.body.querySelectorAll('.ant-collapse-header')].find((node) => (node.textContent ?? '').startsWith('开工前'))
    const body = header?.closest('.ant-collapse-item')?.querySelector('.collapsible-group__body')
    return [...(body?.querySelectorAll('.post-run__kv') ?? [])].map((row) => row.textContent ?? '')
  }

  it('14 行、三样排在末尾（痛点 → 痒点 → 爽点），有值时原文上屏，且不再画大纲', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      prep: {
        素材: '某新闻', 问题: '意味着什么', 受众与标的: '宏观', 传导: 'CPI→利率', 关键读数: '−1.2 亿',
        论证: '资金流出', 简报: '偏空', 逻辑大纲: '事实→结论', 钱怎么办: '不加仓', 身份: '持仓读者',
        心情: '观望', 体裁: '观点评论',
        痛点: '怕这轮回撤接不住', 痒点: '想找个不用等的位置', 爽点: '一句话说清该不该接'
      }
    }))
    const rows = prepRowsText()
    expect(rows).toHaveLength(14)
    expect(rows[11]).toContain('痛点')
    expect(rows[11]).toContain('怕这轮回撤接不住')
    expect(rows[12]).toContain('痒点')
    expect(rows[13]).toContain('爽点')
    // 「逻辑大纲」不在这块画，它的原文也不许在这里出现第二遍。
    expect(rows.some((row) => row.includes('逻辑大纲'))).toBe(false)
    expect(rows.some((row) => row.includes('事实→结论'))).toBe(false)
  })

  it('旧记录没有这三项：画中性「未记录」，行不省', () => {
    registerSnakeHallDetailContent()
    mount(item({
      ...base,
      prep: {
        素材: '某新闻', 问题: '意味着什么', 受众与标的: '宏观', 传导: 'CPI→利率', 关键读数: '−1.2 亿',
        论证: '资金流出', 简报: '偏空', 逻辑大纲: '事实→结论', 钱怎么办: '不加仓', 身份: '持仓读者',
        心情: '观望', 体裁: '观点评论'
      }
    }))
    const rows = prepRowsText()
    expect(rows).toHaveLength(14)
    for (const index of [11, 12, 13]) expect(rows[index]).toContain('这一单没记')
  })
})
