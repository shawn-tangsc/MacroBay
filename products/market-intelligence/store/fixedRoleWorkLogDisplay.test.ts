/**
 * 通用层固定角色（chief / channel-bot）的工作记录走平台文案：
 * 真实 store 写入后标题/字段/失败原因在原生产品文案端口（首页 agentHall.copy）与投影里两语都解析得出；
 * 产品文案表里不再留这些旧键（搬运彻底，不再有第二份默认）。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { recordWork } from '@platform/agent-hall'
import { buildAgentHallProjection } from '@platform/agent-hall/contracts/projection'
import {
  resetAgentHallCopyPortForTests,
  resolveAgentHallCopy
} from '@platform/agent-hall/contracts/copy'
import { resetAgentHallReadPortsForTests } from '@platform/agent-hall/contracts/readPorts'
import { resetAgentRosterForTests } from '@platform/agent-hall/contracts/rosterRegistry'
import { resetHallRecordVerdictPortForTests } from '@platform/agent-hall/contracts/verdict'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import { WORK_LOG_FIXED_ROLE_KEYS } from '@platform/i18n/workLogFixedRoleCopy'

import { productTextKeys, resolveProductTextKey } from '../desktop/shared/i18n/productTextTable'
import { ensureProductAgentHallPorts } from '../service/intelligence/agent-hall/registerProductAgentHallPorts'
import { createWorkLogStore, type WorkLogStore } from '@platform/agent-hall'

const OLD_PRODUCT_KEYS = [
  'pages.intelligence.portal.dashboard.workLog.hall.channelReply',
  'pages.intelligence.portal.dashboard.workLog.hall.channelReplyReason',
  'pages.intelligence.portal.dashboard.workLog.hall.action.channel-bot',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefDispatch',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefOpenGroup',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefAddMembers',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefFallbackFinish',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestRoom',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestSeconds',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefTarget',
  'pages.intelligence.portal.dashboard.workLog.hall.chiefReason'
] as const

let database: DatabaseSync | undefined
let store: WorkLogStore | undefined
beforeEach(() => {
  resetAgentRosterForTests()
  resetAgentHallReadPortsForTests()
  resetHallRecordVerdictPortForTests()
  resetAgentHallCopyPortForTests()
  resetWorkRecordRuntimeForTests()
})
afterEach(() => {
  database?.close()
  database = undefined
  store = undefined
  resetWorkRecordRuntimeForTests()
  resetAgentHallCopyPortForTests()
})

function freshStore(): WorkLogStore {
  database = new DatabaseSync(':memory:')
  store = createWorkLogStore(database)
  ensureProductAgentHallPorts(store)
  return store
}

describe('固定角色工作记录走平台文案', () => {
  it('产品文案表里旧键删净（4 个旧键拼写一个不剩），产品解析器解不出平台键', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const keys = productTextKeys(language)
      for (const oldKey of OLD_PRODUCT_KEYS) expect(keys.has(oldKey), `${language} 还留着 ${oldKey}`).toBe(false)
      expect(resolveProductTextKey(language, WORK_LOG_FIXED_ROLE_KEYS.channelReply)).toBe('')
    }
  })

  it('真实 store 写 chief / channel-bot：详情存平台键，首页 agentHall.copy 与投影两语都解得出', () => {
    const logStore = freshStore()
    recordWork({
      workKey: 'chief:dispatch:ask-1',
      actorId: 'chief',
      event: 'start',
      occurredAt: '2026-12-18T04:00:00.000Z',
      titleKey: WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch,
      titleParams: { target: '申猴 · 情报黑市' },
      payload: { target: '申猴 · 情报黑市', workflow: 'analysis' }
    })
    recordWork({
      workKey: 'chief:dispatch:ask-1',
      actorId: 'chief',
      event: 'fail',
      occurredAt: '2026-12-18T04:00:02.000Z',
      titleKey: WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch,
      titleParams: { target: '申猴 · 情报黑市' },
      payload: { target: '申猴 · 情报黑市', reason: 'bot-not-found', seconds: 2 }
    })
    recordWork({
      workKey: 'channel:dispatch-a',
      actorId: 'channel-bot',
      event: 'fail',
      occurredAt: '2026-12-18T04:01:00.000Z',
      titleKey: WORK_LOG_FIXED_ROLE_KEYS.channelReply,
      payload: { reason: 'dispatch-dsbot-timeout', detail: '这次等太久没等到回答，可以再发一次。' }
    })

    const chiefDetail = logStore.detail('chief:dispatch:ask-1')
    expect(chiefDetail.items.map((item) => item.titleKey)).toEqual([
      WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch,
      WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch
    ])
    const channelDetail = logStore.detail('channel:dispatch-a')
    expect(channelDetail.items[0]?.titleKey).toBe(WORK_LOG_FIXED_ROLE_KEYS.channelReply)
    expect(channelDetail.items[0]?.payload).toMatchObject({ reason: 'dispatch-dsbot-timeout' })

    const requests = [
      { key: WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch, params: { target: '申猴 · 情报黑市' } },
      { key: WORK_LOG_FIXED_ROLE_KEYS.chiefTarget },
      { key: WORK_LOG_FIXED_ROLE_KEYS.chiefReason },
      { key: WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestRoom },
      { key: WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestSeconds },
      { key: WORK_LOG_FIXED_ROLE_KEYS.channelReply },
      { key: WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason }
    ]
    expect(resolveAgentHallCopy('zh-CN', requests)).toEqual([
      '小道童 · 派活 · 申猴 · 情报黑市', '交给', '原因', '群', '用时', '频道应答', '失败原因'
    ])
    expect(resolveAgentHallCopy('en-US', requests)).toEqual([
      'Xiao Daotong · Dispatch · 申猴 · 情报黑市', 'Target', 'Reason', 'Group', 'Duration',
      'Channel reply', 'Failure reason'
    ])

    const declarations = buildAgentHallProjection().declarations
    const chiefDeclaration = declarations.find((entry) => entry.actorKey === 'chief')
    const channelDeclaration = declarations.find((entry) => entry.actorKey === 'channel-bot')
    expect(chiefDeclaration?.titleKeys).toContain(WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch)
    expect(chiefDeclaration?.payload.fields.find((field) => field.name === 'target')?.labelKeys)
      .toEqual([WORK_LOG_FIXED_ROLE_KEYS.chiefTarget])
    expect(channelDeclaration?.payload.fields.find((field) => field.name === 'detail')?.labelKeys)
      .toEqual([WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason])
  })
})
