// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogReader'
import { TaskDetailDrawer } from '../TaskDetailDrawer'
import {
  registerZodiacHallDetailContent,
  registerZodiacHallDetailDefault,
  resetZodiacHallDetailContentsForTest,
  resolveZodiacHallDetailContent,
  zodiacHallDetailLayerOf
} from '../zodiacHallDetailRegistry'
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
const resolveText = (key: string): string => key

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
        { at: '10:43:30', actor: '白鳞 · 选题', data: '选题判断：值得写。', ms: 3_000 },
        { at: '10:43:40', actor: '青鳞 · 快讯', data: '某帖标题\n\n正文第一段。', ms: 10_000 },
        { at: '10:43:50', actor: '巳蛇 · 新闻编辑部', data: '结论：可发', ms: 10_000 }
      ],
      ok: true,
      detail: '通过',
      seconds: 24,
      channel: '未送达'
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
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(createElement(TaskDetailDrawer, { detail, resolveText, onClose: () => undefined })) })
  return document.body.querySelector('[data-detail-slot="content"]')?.textContent ?? ''
}

beforeEach(() => { resetZodiacHallDetailContentsForTest() })
afterEach(() => {
  root?.unmount()
  root = null
  host?.remove()
  host = null
})

describe('发稿线详情注册：真渲染', () => {
  it('postgen 的蛇记录 → 不自排内容，只出殿默认的对象行（不出现三棒/结论）', () => {
    registerSnakeHallDetailContent()
    const text = mount(postgenDetail)
    expect(text).not.toContain('三棒')
    expect(text).not.toContain('结论：')
    expect(zodiacHallDetailLayerOf('zodiac-snake')).toBe('override')
  })

  it('顺序反证（注册表层）：业务覆盖之后再登记一遍默认实现，解析仍是业务那份', () => {
    const business = () => null
    const staleDefault = () => null
    registerZodiacHallDetailContent('zodiac-snake', business)
    registerZodiacHallDetailDefault('zodiac-snake', staleDefault)
    // 模拟 HMR 只重跑 defaults 模块：默认实现在覆盖之后又登记一次，也不许盖回去。
    registerZodiacHallDetailDefault('zodiac-snake', () => null)
    expect(resolveZodiacHallDetailContent('zodiac-snake')).toBe(business)
    expect(zodiacHallDetailLayerOf('zodiac-snake')).toBe('override')
  })

  it('askbot 的蛇记录 → 仍走老发稿单（两向）', () => {
    registerSnakeHallDetailContent()
    const text = mount(askbotDetail)
    expect(text).not.toContain('三棒')
    expect(zodiacHallDetailLayerOf('zodiac-snake')).toBe('override')
  })
})
