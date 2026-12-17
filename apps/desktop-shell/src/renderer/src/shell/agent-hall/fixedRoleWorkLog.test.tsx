// @vitest-environment happy-dom
/**
 * 殿路径（HallOutlet / resolveText）能解出通用层固定角色（chief / channel-bot）的平台键：
 * 注入一个认不出平台键的产品解析口，标题、字段标签与失败原因在两语下仍照常显示。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS } from '@platform/agent-hall/contracts/fixedRoleActors'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { WORK_LOG_FIXED_ROLE_KEYS } from '@platform/i18n/workLogFixedRoleCopy'
import { registerGenericDetailDefaults, setDetailDefaultsContext } from './detailDefaults'
import { TaskDetailDrawer } from './TaskDetailDrawer'
import { hallCopyOf, platformHallResolveText } from './text'

const T = '2026-12-18T04:00:00.000Z'
const roster = [
  { agentId: 'chief', capabilityId: 'fixed', role: 'fixed' as const, title: { 'zh-CN': '小道童', 'en-US': 'Chief' }, order: 1 },
  { agentId: 'channel-bot', capabilityId: 'fixed', role: 'fixed' as const, title: { 'zh-CN': '祖师爷', 'en-US': 'Founder' }, order: 2 }
]
const declarations = FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS.map((declaration) => ({
  actorKey: declaration.actorKey,
  enabled: declaration.enabled,
  payloadSchemaVersion: declaration.payloadSchemaVersion,
  eventKinds: declaration.eventKinds,
  titleKeys: declaration.titleKeys,
  detailRef: declaration.detailRef,
  payload: { fields: declaration.payload.fields }
}))
/** 产品文案解析口：平台固定角色的键它一个都不认识。 */
const productResolveText = (key: string): string => (key.startsWith('workLog.') ? key : `product:${key}`)

const chiefDetail: WorkLogDetail = {
  workKey: 'chief:dispatch:ask-1',
  items: [{
    seq: 1, workKey: 'chief:dispatch:ask-1', revision: 1, actorKey: 'chief', moduleId: null, eventKind: 'work',
    status: 'failed', titleKey: WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch, titleParams: { target: '申猴 · 情报黑市' },
    occurredAt: T, recordedAt: T, bodyState: 'ok', detailRef: {},
    payload: { target: '申猴 · 情报黑市', roomName: '发稿·测试群', seconds: 2, reason: 'bot-not-found' }
  }],
  bodyState: 'ok'
}

const channelDetail: WorkLogDetail = {
  workKey: 'channel:dispatch-a',
  items: [{
    seq: 2, workKey: 'channel:dispatch-a', revision: 1, actorKey: 'channel-bot', moduleId: null, eventKind: 'work',
    status: 'failed', titleKey: WORK_LOG_FIXED_ROLE_KEYS.channelReply, titleParams: {},
    occurredAt: T, recordedAt: T, bodyState: 'ok', detailRef: {},
    payload: { reason: 'dispatch-dsbot-timeout', detail: '这次等太久没等到回答，可以再发一次。' }
  }],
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
  registerGenericDetailDefaults(roster.map((entry) => entry.agentId))
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  setDetailDefaultsContext(undefined)
})

describe('殿里的固定角色文案走平台表', () => {
  it('platformHallResolveText：平台键先由平台解析，其余键回落产品解析口', () => {
    const resolve = platformHallResolveText('zh-CN', productResolveText)
    expect(resolve(WORK_LOG_FIXED_ROLE_KEYS.channelReply)).toBe('频道应答')
    expect(resolve(WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason)).toBe('失败原因')
    expect(resolve('title.key')).toBe('product:title.key')
    const en = platformHallResolveText('en-US', productResolveText)
    expect(en(WORK_LOG_FIXED_ROLE_KEYS.channelReply)).toBe('Channel reply')
    expect(en(WORK_LOG_FIXED_ROLE_KEYS.chiefTarget)).toBe('Target')
  })

  it.each([
    ['zh-CN', { chiefHead: '小道童 · 测试群能力', target: '交给', room: '群', seconds: '用时', channelHead: '祖师爷 · 频道应答', reasonLabel: '失败原因', reasonText: '这次等太久没等到回答，可以再发一次。' }],
    ['en-US', { chiefHead: 'Chief · Test group capability', target: 'Target', room: 'Group', seconds: 'Duration', channelHead: 'Founder · Channel reply', reasonLabel: 'Failure reason', reasonText: '这次等太久没等到回答，可以再发一次。' }]
  ] as const)('%s：chief 与 channel-bot 的详情显示标题、字段标签与失败原因', (language, expected) => {
    const copy = hallCopyOf(language)
    const resolveText = platformHallResolveText(language, productResolveText)
    setDetailDefaultsContext({ roster, declarations, language, copy, resolveText })
    mount(createElement(TaskDetailDrawer, {
      detail: chiefDetail,
      copy,
      roster,
      declarations,
      language,
      resolveText: productResolveText,
      onClose: () => undefined,
      timeOf: () => '04:00',
      leadOf: () => undefined
    }))
    const chiefText = document.body.textContent ?? ''
    expect(document.body.querySelector('.agent-task-detail__title')?.textContent).toBe(expected.chiefHead)
    expect(chiefText).toContain(expected.target)
    expect(chiefText).toContain('申猴 · 情报黑市')
    expect(chiefText).toContain(expected.room)
    expect(chiefText).toContain('发稿·测试群')
    expect(chiefText).toContain(expected.seconds)

    act(() => { root?.unmount() })
    root = null
    document.body.innerHTML = ''
    mount(createElement(TaskDetailDrawer, {
      detail: channelDetail,
      copy,
      roster,
      declarations,
      language,
      resolveText: productResolveText,
      onClose: () => undefined,
      timeOf: () => '04:00',
      leadOf: () => undefined
    }))
    const channelText = document.body.textContent ?? ''
    expect(document.body.querySelector('.agent-task-detail__title')?.textContent).toBe(expected.channelHead)
    expect(channelText).toContain(expected.reasonLabel)
    expect(channelText).toContain(expected.reasonText)
    expect(channelText).not.toContain(WORK_LOG_FIXED_ROLE_KEYS.channelReply)
    expect(channelText).not.toContain(WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason)
  })
})
