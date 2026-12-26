// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join as pathJoin } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('./PostGenNewsroomDetail', () => ({
  PostGenNewsroomDetail: (props: { fallback: ReactElement }) => props.fallback
}))

import type { WorkLogDetail } from '@platform/agent-hall'
import { POST_RUN_TEXT } from './postRunDetailText'
import {
  registerHallDetailContent,
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent,
  hallDetailLayerOf
} from '@platform/agent-hall/desktop/detailRegistry'
import { registerSnakeHallDetailContent } from './registerSnakeHallDetail'

/**
 * 发稿线详情注册的**真渲染**守卫（2026-12-13 真机回归后）：
 *
 * 之前只有「源码里有没有这个字符串」的扫描用例，结果注册被 defaults 循环盖回去都没发现——
 * 真机 19:3x 的抽屉里只剩「关于〈…〉的帖子」。所以这里**真的把抽屉挂起来渲染**：
 * 1. `postgen:` 的蛇记录 → **不自排内容**（用户 2026-12-13：不许我方发挥），只出殿默认的对象行；
 * 2. 顺序反证（注册表层）：业务覆盖之后重跑 defaults → 解析仍是业务那份；
 * 3. `askbot:` 的蛇记录 → 仍走老发稿单。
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
  [POST_RUN_TEXT.outcome.fail]: '失败',
  [POST_RUN_TEXT.outcome.run]: '进行中',
  [POST_RUN_TEXT.outcome.partial]: '已结论',
  [POST_RUN_TEXT.deliverState.sent]: '已推送手机',
  [POST_RUN_TEXT.phone.unconfirmed]: '手机未送达',
  [POST_RUN_TEXT.phone.none]: '手机未发送',
  [POST_RUN_TEXT.products.review]: '审稿意见',
  [POST_RUN_TEXT.collab.group]: '群名',
  [POST_RUN_TEXT.collab.members]: '成员',
  [POST_RUN_TEXT.deliver.channel]: '渠道',
  [POST_RUN_TEXT.deliver.at]: '时刻',
  [POST_RUN_TEXT.deliver.retry]: '重试',
  [POST_RUN_TEXT.fail.step]: '哪一步',
  [POST_RUN_TEXT.fail.last]: '最后一次',
  // 2026-12-14 十一棒定稿规格新增的键（③④⑥⑦）。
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
  [POST_RUN_TEXT.actorUnknown]: '未知角色'
})
const resolveText = (key: string): string => LABELS[key] ?? key

const postgenDetail: WorkLogDetail = {
  workKey: 'postgen:巳蛇 · 生成帖子 · 某帖@2026-12-13T10:43:26.540Z',
  items: [{
    seq: 9,
    workKey: 'postgen:巳蛇 · 生成帖子 · 某帖@2026-12-13T10:43:26.540Z',
    revision: 2,
    actorKey: 'zodiac-snake' as never,
    moduleId: 'news',
    eventKind: 'ai-action' as never,
    status: 'succeeded' as never,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈某帖〉的帖子' },
    occurredAt: '2026-12-13T10:43:26.540Z',
    recordedAt: '2026-12-13T10:43:26.540Z',
    bodyState: 'ok' as never,
    detailRef: { groupName: '巳蛇 · 生成帖子 · 某帖', roomId: 'room-1', newsItemId: 'news-1' },
    payload: {
      kind: 'post-generation',
      news: { itemId: 'news-1', title: '某帖', url: 'https://www.example.com/a', publishedAt: '2026-12-13T10:00:00.000Z' },
      steps: [
        { at: '2026-12-13T10:43:30.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 3_000 },
        { at: '2026-12-13T10:43:40.000Z', actor: '青鳞 · 快讯', name: '正文', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
        { at: '2026-12-13T10:43:50.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发', ms: 10_000 }
      ],
      schema: 2,
      post: { title: '某帖标题', body: '正文第一段。' },
      ok: true,
      detail: '通过',
      seconds: 24,
      channel: '手机已送达',
      delivery: { state: 'sent', at: '2026-12-13T10:43:52.000Z' }
    }
  }],
  bodyState: 'ok' as never
}

const askbotDetail: WorkLogDetail = {
  ...postgenDetail,
  workKey: 'askbot:post-x',
  items: [{ ...postgenDetail.items[0]!, workKey: 'askbot:post-x', payload: {} }]
}

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(detail: WorkLogDetail): string {
  const renderer = resolveHallDetailContent('zodiac-snake')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(renderer === undefined ? null : renderer(detail as never, resolveText)) })
  return host.textContent ?? ''
}

beforeEach(() => { resetHallDetailContentsForTest() })
afterEach(() => {
  root?.unmount()
  root = null
  host?.remove()
  host = null
})

describe('发稿线详情注册：真渲染', () => {
  it('postgen 的蛇记录 → 定稿八块按序出现，过程三棒含原文', () => {
    registerSnakeHallDetailContent()
    const text = mount(postgenDetail)
    // 正文块 + 状态条 + 过程 + 开工前 + 产物 + 群与协作 + 发布（失败四件只在失败单）。
    expect(text).toContain('某帖标题')
    expect(text).toContain('正文第一段')
    expect(text).toContain('成稿成功')
    expect(text).toContain('已推送手机')
    // 八块（2026-12-14 定稿）：过程 → 判断 → 素材 → 开工前 → 大纲 → 审稿 → 发布。
    for (const label of ['过程', '判断', '素材', '开工前', '大纲', '审稿', '发布']) {
      expect(text, `缺组：${label}`).toContain(label)
    }
    expect(text).not.toContain('失败四件')
    // 过程三棒：三行，含每棒原文与步骤名。
    expect(text).toContain('选题判断')
    expect(text).toContain('审稿')
    expect(text).toContain('结论：可发')
    expect(hallDetailLayerOf('zodiac-snake')).toBe('override')
  })

  it('顺序反证（注册表层）：业务覆盖之后再登记一遍默认实现，解析仍是业务那份', () => {
    const business = () => null
    const staleDefault = () => null
    registerHallDetailContent('zodiac-snake', business)
    registerHallDetailDefault('zodiac-snake', staleDefault)
    // 模拟 HMR 只重跑 defaults 模块：默认实现在覆盖之后又登记一次，也不许盖回去。
    registerHallDetailDefault('zodiac-snake', () => null)
    expect(resolveHallDetailContent('zodiac-snake')).toBe(business)
    expect(hallDetailLayerOf('zodiac-snake')).toBe('override')
  })

  it('askbot 的蛇记录 → 仍走老发稿单（两向）', () => {
    registerSnakeHallDetailContent()
    const text = mount(askbotDetail)
    expect(text).not.toContain('三棒')
    expect(hallDetailLayerOf('zodiac-snake')).toBe('override')
  })
})
