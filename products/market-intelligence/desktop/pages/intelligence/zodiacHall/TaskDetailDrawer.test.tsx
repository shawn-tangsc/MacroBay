// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogReader'
import { TaskDetailDrawer } from './TaskDetailDrawer'

/**
 * 详情抽屉骨架（用户 2026-12-12 定）：
 * 1. 点开一条 → 页面级抽屉，里面**只有** 头像 + 标题 + 关闭 + 空内容槽；
 * 2. 标题与卡片第一行同源（同一份 cardHeadAndSubjectOf 的 head）；
 * 3. 没有模块注册内容时，内容槽里一个字都没有——不写「暂无」，也不画占位。
 */
const detail: WorkLogDetail = {
  workKey: 'trigger:l1',
  items: [{
    seq: 9,
    workKey: 'trigger:l1',
    revision: 1,
    actorKey: 'zodiac-monkey' as never,
    moduleId: 'sentiment',
    eventKind: 'rule-trigger' as never,
    status: 'succeeded' as never,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.ruleTrigger',
    titleParams: { object: '某交易所转入 5 万枚 BTC' },
    occurredAt: '2026-12-12T08:00:00.000Z',
    recordedAt: '2026-12-12T08:00:00.000Z',
    bodyState: 'ok' as never,
    detailRef: {}
  }],
  bodyState: 'ok'
}

const resolveText = (key: string): string => (key.endsWith('.close') ? '关闭' : key)

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(element: React.ReactElement): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(element) })
}
afterEach(() => {
  root?.unmount()
  root = null
  host?.remove()
  host = null
})

describe('详情抽屉骨架', () => {
  it('只有头像、标题与关闭；内容槽为空、不写占位字', () => {
    mount(createElement(TaskDetailDrawer, { detail, resolveText, onClose: () => undefined }))
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.querySelector('.zodiac-task-detail__avatar')).not.toBeNull()
    const title = dialog!.querySelector('.zodiac-task-detail__title')?.textContent ?? ''
    expect(title).toContain('申猴')
    const slot = dialog!.querySelector('[data-detail-slot="content"]')
    expect(slot).not.toBeNull()
    // footer 槽不传就不渲染：不占位、不留白框。
    expect(dialog!.querySelector('[data-detail-slot="footer"]')).toBeNull()
    // 内容槽由模块注册填充；默认实现只出「结论 / 对象 / 可见字段」，绝不写占位话。
    const text = slot!.textContent ?? ''
    expect(text).not.toContain('暂无')
    expect(text).not.toContain('没有记录内容')
    expect(text).not.toContain('请更新应用')
  })

  it('关闭：点 ✓ 与按 Esc 都会回调', () => {
    const onClose = vi.fn()
    mount(createElement(TaskDetailDrawer, { detail, resolveText, onClose }))
    const close = document.body.querySelector('.zodiac-task-detail__close') as HTMLButtonElement
    expect(close.getAttribute('aria-label')).toBe('关闭')
    close.click()
    expect(onClose).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('关闭是平台的 IconButton，不是手写按钮', () => {
    mount(createElement(TaskDetailDrawer, { detail, resolveText, onClose: () => undefined }))
    const close = document.body.querySelector('[role="dialog"] .zodiac-task-detail__close')
    expect(close, '关闭按钮要留在原位（CSS 靠这个类定位）').not.toBeNull()
    // 平台组件的自有类名是「用的是 IconButton」在 DOM 里的唯一证据；
    // 手写 <button> + svg 拿不到它（平台守卫扫源码，这条在渲染结果上守同一件事）。
    expect(close!.className).toContain('icon-button')
    // 原型 .drawer__x 是 24×24 ＋ 1px 描边 ＋ surface-soft 底：走组件的 solid 变体，
    // 不在产品 CSS 里再写一份宽高与描边（两份定义谁生效看加载顺序）。
    expect(close!.className).toContain('icon-button--solid')
    expect(close!.getAttribute('aria-label')).toBe('关闭')
  })

  it('§12.5：角色表里查不到的 actor，标题与读屏名都不出 zodiac- 裸键', () => {
    const unknown: WorkLogDetail = {
      ...detail,
      workKey: 'trigger:ghost',
      items: [{ ...detail.items[0]!, workKey: 'trigger:ghost', actorKey: 'zodiac-ghost' as never }]
    }
    const resolve = (key: string): string => key.endsWith('.actorUnknown') ? '未知角色' : resolveText(key)
    mount(createElement(TaskDetailDrawer, { detail: unknown, resolveText: resolve, onClose: () => undefined }))
    const dialog = document.body.querySelector('[role="dialog"]')!
    const title = dialog.querySelector('.zodiac-task-detail__title')?.textContent ?? ''
    expect(title, '标题不许露出内部键').not.toContain('zodiac-')
    expect(title, '名字位回落成「未知角色」，不是空串').toContain('未知角色')
    expect(dialog.getAttribute('aria-label') ?? '', '读屏名同一条规矩').not.toContain('zodiac-')
  })

  it('footer 槽：传了就贴在内容下面（不传时不渲染，见上一条）', () => {
    mount(createElement(TaskDetailDrawer, {
      detail, resolveText, onClose: () => undefined, footer: createElement('button', null, '发送')
    }))
    const footer = document.body.querySelector('[data-detail-slot="footer"]')
    expect(footer?.textContent).toBe('发送')
  })

  it('detail 为 null 时什么都不渲染', () => {
    mount(createElement(TaskDetailDrawer, { detail: null, resolveText, onClose: () => undefined }))
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('默认详情：结论在最上面', () => {
  it('有 summary 时，第一块就是那句结论', () => {
    const withSummary = {
      ...detail,
      items: [{ ...detail.items[0], summary: '偏空 · 强度 3/5 · 这条新闻压风险资产' }]
    } as unknown as typeof detail
    mount(createElement(TaskDetailDrawer, { detail: withSummary, resolveText, onClose: () => undefined }))
    const first = document.body.querySelector('.zodiac-task-detail__body .zodiac-hall__detail-conclusion')
    expect(first?.textContent).toContain('偏空 · 强度 3/5')
  })
})

describe('申猴新闻分析：有投影就画内容页，没有回落默认块（用户 2026-12-12）', () => {
  const projected: WorkLogDetail = {
    ...detail,
    newsAnalysisDetail: {
      verdict: { line: '宏观 · 持有美债与加密资产的人' },
      object: { title: '某交易所转入 5 万枚 BTC' },
      why: { strength: 3, strengthReason: '按周全额变现', audience: 'BTC 现货交易者' },
      whatText: '交易员把多单加到 1,567 枚，持仓价值 7,506 万美元。',
      transmission: '影响 Hyperliquid 这一家平台的 BTC 永续市场。',
      checks: [{ effect: 'supports', label: 'BTC 现货 ETF 1 日净流入', value: '−1.21 亿美元', observedAt: '12-11' }],
      meta: { asOf: '12-12 13:00', facts: 41, evidence: 28, calls: 4, tokens: { input: 60000, output: 2400 }, triggerReason: '稳定币日频数据到货' }
    }
  }

  it('有投影：九块该出的都出，技术元数据只在折叠里、不印题面版本', () => {
    mount(createElement(TaskDetailDrawer, { detail: projected, resolveText, onClose: () => undefined }))
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.querySelectorAll('.zodiac-hall__na-block').length).toBeGreaterThanOrEqual(4)
    expect(dialog.textContent).toContain('「某交易所转入 5 万枚 BTC」')
    expect(dialog.textContent).toContain('−1.21 亿美元')
    expect(dialog.textContent).toContain('12-11')
    expect(dialog.querySelector('.zodiac-hall__na-meta-block')).not.toBeNull()
    const text = dialog.textContent ?? ''
    expect(text).not.toContain('news-analysis')
    expect(text).not.toContain('暂无')
    expect(text).not.toContain('未写明')
  })

  it('没有投影：回落默认块，不出现内容页的块', () => {
    mount(createElement(TaskDetailDrawer, { detail, resolveText, onClose: () => undefined }))
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('.zodiac-hall__na-block')).toBeNull()
    expect(dialog.querySelector('.zodiac-hall__detail-default')).not.toBeNull()
  })
})
