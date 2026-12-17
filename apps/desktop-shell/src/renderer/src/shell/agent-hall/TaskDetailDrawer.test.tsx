// @vitest-environment happy-dom
/**
 * 壳层详情抽屉骨架（B2b-2b，§9.8 验收 2/3/4）：
 *  - 只有头像、标题、状态药丸与关闭；内容槽默认画通用默认块（结论/对象/可见字段），不写占位字；
 *  - 关闭按钮与 Esc 都回调；footer 不传不渲染、传了贴底；
 *  - 业务注册（overrides）优先于通用默认；detail 为 null 什么都不渲染。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import {
  registerHallDetailContent,
  registerHallDetailDefault,
  resetHallDetailContentsForTest
} from '@platform/agent-hall/desktop/detailRegistry'

import { TaskDetailDrawer } from './TaskDetailDrawer'
import { hallCopyOf } from './text'
import { registerGenericDetailDefaults, setDetailDefaultsContext } from './detailDefaults'

const T = '2026-12-12T08:00:00.000Z'
const copy = hallCopyOf('zh-CN')
const roster = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: { 'zh-CN': '甲 · 场所A', 'en-US': 'A' }, order: 1 }
]
const declarations = [
  {
    actorKey: 'lead-a',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work' as const],
    titleKeys: ['title.key'],
    detailRef: [],
    payload: { fields: [{ name: 'note', visible: true, labelKeys: ['lbl.note'] }] }
  }
]
const resolveText = (key: string): string => {
  if (key === 'title.key') return '甲 · 场所A · 研判'
  if (key === 'lbl.note') return '备注'
  return key
}

const detail: WorkLogDetail = {
  workKey: 'run:1',
  items: [
    {
      seq: 9, workKey: 'run:1', revision: 1, actorKey: 'lead-a', moduleId: null, eventKind: 'work',
      status: 'succeeded', titleKey: 'title.key', titleParams: { object: '对象A' },
      occurredAt: T, recordedAt: T, bodyState: 'ok', detailRef: {}, summary: '摘要A'
    }
  ],
  bodyState: 'ok'
}

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(element: React.ReactElement): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(element) })
}

beforeEach(() => {
  resetHallDetailContentsForTest()
  setDetailDefaultsContext({ roster, declarations, language: 'zh-CN', copy, resolveText })
  registerGenericDetailDefaults(['lead-a'])
})

afterEach(() => {
  root?.unmount()
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  setDetailDefaultsContext(undefined)
  resetHallDetailContentsForTest()
})

const baseProps = {
  detail,
  copy,
  roster,
  declarations,
  language: 'zh-CN' as const,
  resolveText,
  onClose: () => undefined,
  timeOf: () => '08:00',
  leadOf: () => undefined
}

describe('壳层详情抽屉骨架', () => {
  it('头像、标题与关闭都在；内容槽画默认块（结论/对象/字段），不写占位字', () => {
    mount(createElement(TaskDetailDrawer, baseProps))
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.querySelector('.agent-task-detail__avatar')).not.toBeNull()
    expect(dialog!.querySelector('.agent-task-detail__title')?.textContent).toContain('甲 · 场所A')
    const slot = dialog!.querySelector('[data-detail-slot="content"]')
    expect(slot).not.toBeNull()
    expect(dialog!.querySelector('[data-detail-slot="footer"]')).toBeNull()
    const text = slot!.textContent ?? ''
    expect(text).not.toContain('暂无')
    expect(text).not.toContain('请更新应用')
    // 默认块只出「结论 / 对象 / 可见字段」；没 payload 就不画那格，不印键名。
    expect(slot!.querySelector('.agent-hall__detail-conclusion')?.textContent).toBe('摘要A')
    expect(slot!.querySelector('.agent-hall__detail-object')?.textContent).toContain('「对象A」')
    expect(text).not.toContain('lbl.note')
  })

  it('关闭：点按钮与按 Esc 都回调', () => {
    const onClose = vi.fn()
    mount(createElement(TaskDetailDrawer, { ...baseProps, onClose }))
    const close = document.body.querySelector('.agent-task-detail__head button') as HTMLButtonElement
    expect(close.getAttribute('aria-label')).toBe('关闭')
    close.click()
    expect(onClose).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('footer 槽：传了就贴底；detail 为 null 什么都不渲染', () => {
    mount(createElement(TaskDetailDrawer, { ...baseProps, footer: createElement('button', null, '发送') }))
    expect(document.body.querySelector('[data-detail-slot="footer"]')?.textContent).toBe('发送')
    act(() => root?.unmount())
    root = null
    mount(createElement(TaskDetailDrawer, { ...baseProps, detail: null }))
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('业务注册覆盖默认（overrides 优先）：槽里换成业务内容', () => {
    registerHallDetailContent('lead-a', () => createElement('div', { 'data-probe': 'business' }, '业务详情'))
    mount(createElement(TaskDetailDrawer, baseProps))
    expect(document.body.querySelector('[data-probe="business"]')).not.toBeNull()
    expect(document.body.querySelector('.agent-hall__detail-default')).toBeNull()
  })

  it('不注册任何内容（无默认无业务）：内容槽为空、不写占位字', () => {
    const unknownDetail: WorkLogDetail = {
      ...detail,
      items: [{ ...detail.items[0]!, actorKey: 'lead-unregistered' }]
    }
    mount(createElement(TaskDetailDrawer, { ...baseProps, detail: unknownDetail }))
    const slot = document.body.querySelector('[data-detail-slot="content"]')
    expect(slot).not.toBeNull()
    expect(slot!.textContent).toBe('')
    const text = document.body.textContent ?? ''
    expect(text).not.toContain('暂无')
    expect(text).not.toContain('无内容')
    expect(text).not.toContain('请更新应用')
  })

  it('注册顺序反过来结果不变：先业务后默认、先默认后业务，业务都优先', () => {
    registerHallDetailContent('lead-a', () => createElement('div', { 'data-probe': 'business-first' }, '业务'))
    registerHallDetailDefault('lead-a', () => createElement('div', { 'data-probe': 'default-after' }, '默认'))
    mount(createElement(TaskDetailDrawer, baseProps))
    expect(document.body.querySelector('[data-probe="business-first"]')).not.toBeNull()
    expect(document.body.querySelector('[data-probe="default-after"]')).toBeNull()
    act(() => root?.unmount())
    root = null
    resetHallDetailContentsForTest()
    registerHallDetailDefault('lead-a', () => createElement('div', { 'data-probe': 'default-first' }, '默认'))
    registerHallDetailContent('lead-a', () => createElement('div', { 'data-probe': 'business-after' }, '业务'))
    mount(createElement(TaskDetailDrawer, baseProps))
    expect(document.body.querySelector('[data-probe="business-after"]')).not.toBeNull()
    expect(document.body.querySelector('[data-probe="default-first"]')).toBeNull()
  })

  it('小弟写的行点开是所属主代理人那一页（kind 取 leadOf）', () => {
    registerHallDetailContent('lead-a', () => createElement('div', { 'data-probe': 'lead-page' }, '主人页'))
    const deputyDetail: WorkLogDetail = {
      ...detail,
      items: [{ ...detail.items[0]!, actorKey: 'deputy-a' }]
    }
    mount(createElement(TaskDetailDrawer, { ...baseProps, detail: deputyDetail, leadOf: (key) => (key === 'deputy-a' ? 'lead-a' : undefined) }))
    expect(document.body.querySelector('[data-probe="lead-page"]')).not.toBeNull()
  })

  it('业务详情按 kind 路由：四类原有 overrides（子鼠/申猴/巳蛇/寅虎）在壳抽屉里各自生效', () => {
    const kinds = ['zodiac-rat', 'zodiac-monkey', 'zodiac-snake', 'zodiac-tiger'] as const
    for (const kind of kinds) {
      registerHallDetailDefault(kind, () => createElement('div', { 'data-default': kind }, '默认'))
      registerHallDetailContent(kind, () => createElement('div', { 'data-kind': kind }, `业务-${kind}`))
    }
    for (const kind of kinds) {
      act(() => root?.unmount())
      root = null
      document.body.innerHTML = ''
      const singleRoster = [
        { agentId: kind, capabilityId: 'cap', role: 'lead' as const, title: { 'zh-CN': kind, 'en-US': kind }, order: 1 }
      ]
      mount(
        createElement(TaskDetailDrawer, {
          ...baseProps,
          roster: singleRoster,
          declarations: [],
          detail: { ...detail, items: [{ ...detail.items[0]!, actorKey: kind }] }
        })
      )
      expect(document.body.querySelector(`[data-kind="${kind}"]`), `${kind} 应走业务内容`).not.toBeNull()
      expect(document.body.querySelector(`[data-default="${kind}"]`), `${kind} 不应退回默认`).toBeNull()
    }
  })

  it('业务渲染器返回 null（数据缺席）→ 退回通用默认块，不是空槽', () => {
    registerHallDetailDefault('lead-a', () => createElement('div', { 'data-probe': 'default-block' }, '默认字段块'))
    registerHallDetailContent('lead-a', () => null)
    mount(createElement(TaskDetailDrawer, baseProps))
    expect(document.body.querySelector('[data-probe="default-block"]')).not.toBeNull()
  })

  it('交接行在抽屉里显示：交出方「已交给 X」、接手方「从 X 接手」', () => {
    const twoRoles = [
      ...roster,
      { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead' as const, title: { 'zh-CN': '乙', 'en-US': 'B' }, order: 2 }
    ]
    const handoffDetail: WorkLogDetail = {
      ...detail,
      items: [{ ...detail.items[0]!, handoffTo: 'lead-b' }]
    }
    mount(createElement(TaskDetailDrawer, { ...baseProps, roster: twoRoles, detail: handoffDetail }))
    expect(document.body.querySelector('.agent-task-detail__handoff')?.textContent).toBe('已交给 乙')
    act(() => root?.unmount())
    root = null
    document.body.innerHTML = ''
    const acceptedDetail: WorkLogDetail = {
      ...detail,
      items: [{ ...detail.items[0]!, actorKey: 'lead-b', acceptedFrom: 'lead-a' }]
    }
    mount(createElement(TaskDetailDrawer, { ...baseProps, roster: twoRoles, detail: acceptedDetail }))
    expect(document.body.querySelector('.agent-task-detail__handoff')?.textContent).toBe('从 甲 · 场所A 接手')
  })
})
