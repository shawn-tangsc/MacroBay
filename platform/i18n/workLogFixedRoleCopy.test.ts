/**
 * 通用层固定角色（chief / channel-bot）工作记录文案：中英各一份、键集相等、
 * 声明里用到的标题/字段/原因键全部解析得出，未知键返回 null（交给产品端口）。
 */
import { describe, expect, it } from 'vitest'

import {
  WORK_LOG_FIXED_ROLE_KEYS,
  isWorkLogFixedRoleKey,
  resolveWorkLogFixedRoleCopy,
  type WorkLogFixedRoleCopyLanguage
} from './workLogFixedRoleCopy'
import { FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS } from '../agent-hall/contracts/fixedRoleActors'

const LANGUAGES: readonly WorkLogFixedRoleCopyLanguage[] = ['zh-CN', 'en-US']
const KEYS = Object.values(WORK_LOG_FIXED_ROLE_KEYS)

describe('固定角色工作记录文案', () => {
  it('两语每个键都解析得出，且不出现键名回显', () => {
    for (const language of LANGUAGES) {
      for (const key of KEYS) {
        expect(isWorkLogFixedRoleKey(key)).toBe(true)
        const text = resolveWorkLogFixedRoleCopy(language, key)
        expect(text, `${language} ${key}`).not.toBeNull()
        expect(text?.trim(), `${language} ${key}`).not.toBe('')
        expect(text).not.toBe(key)
      }
    }
  })

  it('标题、字段标签与失败原因两语各是各的句子；参数会填进模板', () => {
    expect(resolveWorkLogFixedRoleCopy('zh-CN', WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch, { target: '申猴' }))
      .toBe('小道童 · 派活 · 申猴')
    expect(resolveWorkLogFixedRoleCopy('en-US', WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch, { target: '申猴' }))
      .toBe('Xiao Daotong · Dispatch · 申猴')
    expect(resolveWorkLogFixedRoleCopy('zh-CN', WORK_LOG_FIXED_ROLE_KEYS.channelReply)).toBe('频道应答')
    expect(resolveWorkLogFixedRoleCopy('en-US', WORK_LOG_FIXED_ROLE_KEYS.channelReply)).toBe('Channel reply')
    expect(resolveWorkLogFixedRoleCopy('zh-CN', WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason)).toBe('失败原因')
    expect(resolveWorkLogFixedRoleCopy('en-US', WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason)).toBe('Failure reason')
    expect(resolveWorkLogFixedRoleCopy('zh-CN', WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestRoom)).toBe('群')
    expect(resolveWorkLogFixedRoleCopy('en-US', WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestRoom)).toBe('Group')
    expect(resolveWorkLogFixedRoleCopy('zh-CN', WORK_LOG_FIXED_ROLE_KEYS.chiefTarget)).toBe('交给')
    expect(resolveWorkLogFixedRoleCopy('en-US', WORK_LOG_FIXED_ROLE_KEYS.chiefTarget)).toBe('Target')
  })

  it('未知键返回 null（不抢产品文案端口），中英键集完全一致', () => {
    expect(resolveWorkLogFixedRoleCopy('zh-CN', 'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest')).toBeNull()
    expect(resolveWorkLogFixedRoleCopy('zh-CN', 'no.such.key')).toBeNull()
    const zh = KEYS.filter((key) => resolveWorkLogFixedRoleCopy('zh-CN', key) !== null)
    const en = KEYS.filter((key) => resolveWorkLogFixedRoleCopy('en-US', key) !== null)
    expect(zh).toEqual(en)
    expect(zh).toHaveLength(KEYS.length)
  })

  it('固定角色声明引用的每个标题键与可见字段标签键都能在两语解析', () => {
    for (const declaration of FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS) {
      expect(declaration.titleKeys.length).toBeGreaterThan(0)
      for (const key of declaration.titleKeys) {
        for (const language of LANGUAGES) expect(resolveWorkLogFixedRoleCopy(language, key), `${language} ${key}`).not.toBeNull()
      }
      for (const field of declaration.payload.fields) {
        for (const key of field.labelKeys ?? []) {
          for (const language of LANGUAGES) {
            expect(resolveWorkLogFixedRoleCopy(language, key), `${language} ${key}`).not.toBeNull()
          }
        }
      }
    }
  })
})
