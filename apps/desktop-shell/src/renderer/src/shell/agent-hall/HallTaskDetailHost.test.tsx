// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  registerHallDetailContent,
  resetHallDetailContentsForTest
} from '@platform/agent-hall/desktop/detailRegistry'
import { openHallTaskDetail } from '@platform/agent-hall/desktop/taskDetailOpener'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { HallTaskDetailHost } from './HallTaskDetailHost'

/**
 * 殿详情抽屉的常驻宿主：能力包/产品页调 openHallTaskDetail(workKey, { returnFocusTo }) 后，
 * 复用既有 TaskDetailDrawer 打开该记录；Esc/关闭后焦点回到触发点；空闲时不读 projection/detail。
 */
const T = '2026-12-25T05:30:00.000Z'

const detail: WorkLogDetail = {
  workKey: 'run:new',
  items: [{
    seq: 1, workKey: 'run:new', revision: 1, actorKey: 'zodiac-dog', moduleId: null, eventKind: 'work',
    status: 'succeeded', titleKey: 'title.dog', titleParams: { object: 'BTC 永续 · 持仓研判' },
    occurredAt: T, recordedAt: T, bodyState: 'ok', detailRef: { runId: 'new' }
  }],
  bodyState: 'ok',
  analysisBody: { paragraphs: ['结论正文。'], triggerReason: '资金费率结算点快评' }
}

const projection = {
  roster: [{
    agentId: 'zodiac-dog', capabilityId: 'derivatives', role: 'lead' as const,
    title: { 'zh-CN': '戌狗 · 合约赌坊', 'en-US': 'Dog' }, order: 1
  }],
  fixedRoles: [],
  declarations: [{
    actorKey: 'zodiac-dog', enabled: true, payloadSchemaVersion: 1,
    eventKinds: ['work' as const], titleKeys: ['title.dog'], detailRef: [], payload: { fields: [] }
  }],
  duty: { today: 1, lastAt: T, failed: 0 }
}

const globals = window as unknown as { platform?: unknown }
const originalPlatform = globals.platform
let root: Root | undefined
let host: HTMLElement | undefined

function mountHost(): void {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(HallTaskDetailHost, { language: 'zh-CN' })
    }))
  })
}

beforeEach(() => {
  resetHallDetailContentsForTest()
  registerHallDetailContent('zodiac-dog', (detailView) => createElement(
    'div',
    { 'data-dog-detail': '' },
    detailView.analysisBody?.paragraphs.join('|') ?? ''
  ))
})

afterEach(async () => {
  if (root !== undefined) await act(async () => { root!.unmount() })
  host?.remove()
  root = undefined
  host = undefined
  globals.platform = originalPlatform
  resetHallDetailContentsForTest()
})

describe('HallTaskDetailHost', () => {
  it('空闲时不读 projection/detail；打开后渲染既有 TaskDetailDrawer，Esc 关闭并把焦点还给触发点', async () => {
    const list = vi.fn(async () => ({ state: 'available', page: { items: [] } }))
    const projectionFn = vi.fn(async () => ({ state: 'available', projection }))
    const detailFn = vi.fn(async () => ({ state: 'available', detail }))
    globals.platform = {
      agentHall: {
        list,
        projection: projectionFn,
        detail: detailFn,
        copy: vi.fn(async () => ({ state: 'available', texts: [] }))
      }
    }
    mountHost()
    expect(projectionFn).not.toHaveBeenCalled()
    expect(detailFn).not.toHaveBeenCalled()

    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    await act(async () => { openHallTaskDetail('run:new', { returnFocusTo: trigger }) })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })

    const drawer = document.querySelector('[data-detail-work-key="run:new"]')
    expect(drawer).not.toBeNull()
    expect(drawer?.querySelector('[data-dog-detail]')?.textContent).toBe('结论正文。')
    expect(projectionFn).toHaveBeenCalledTimes(1)
    expect(detailFn).toHaveBeenCalledWith('run:new')

    // 焦点先落到抽屉里的关闭键（用户按 Esc 时焦点在抽屉内），关闭后应回到触发点。
    const closeButton = drawer!.querySelector<HTMLButtonElement>('button')!
    closeButton.focus()
    expect(document.activeElement).toBe(closeButton)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(document.querySelector('[data-detail-work-key="run:new"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('打开失败（detail 读不到）：不画空抽屉', async () => {
    globals.platform = {
      agentHall: {
        list: vi.fn(async () => ({ state: 'available', page: { items: [] } })),
        projection: vi.fn(async () => ({ state: 'available', projection })),
        detail: vi.fn(async () => ({ state: 'unavailable' })),
        copy: vi.fn(async () => ({ state: 'available', texts: [] }))
      }
    }
    mountHost()
    await act(async () => { openHallTaskDetail('run:missing') })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[data-detail-work-key]')).toBeNull()
  })
})
