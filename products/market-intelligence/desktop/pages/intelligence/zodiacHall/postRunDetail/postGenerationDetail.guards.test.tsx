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
  [POST_RUN_TEXT.phone.ok]: '手机已送达',
  [POST_RUN_TEXT.phone.unconfirmed]: '手机未送达',
  [POST_RUN_TEXT.phone.none]: '手机未发送',
  [POST_RUN_TEXT.products.review]: '审稿意见',
  [POST_RUN_TEXT.collab.group]: '群名',
  [POST_RUN_TEXT.collab.members]: '成员',
  [POST_RUN_TEXT.deliver.channel]: '渠道',
  [POST_RUN_TEXT.deliver.at]: '时刻',
  [POST_RUN_TEXT.deliver.retry]: '重试',
  [POST_RUN_TEXT.fail.step]: '哪一步',
  [POST_RUN_TEXT.fail.last]: '最后一次'
})
const resolveText = (key: string): string => LABELS[key] ?? key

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
      expect(value.startsWith('post-run__'), `出现白名单外的新样式类：${value}`).toBe(true)
    }
  })
})
