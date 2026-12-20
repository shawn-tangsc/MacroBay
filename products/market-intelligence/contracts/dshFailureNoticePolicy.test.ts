import { describe, expect, it } from 'vitest'

import { productText } from '../desktop/shared/i18n/productText'
import {
  dshFailureCodeOf, dshFailureCopySegment, dshFailureNoticePolicy, dshSystemNoticeKey, shouldSendDshSystemNotice,
  type DshFailureCode
} from '@platform/ai/agent/capabilities/dshFailureNoticePolicy'

/**
 * DSH 报错的通知分层（用户 2026-12-05）：**一次失败只发一条通知**。
 * 任务级复用该任务已有通知；只有系统级（额度／DSH 没在跑）另开一条，三档（中心＋桌面＋手机）都要，
 * 且同类同一天只发一次。
 */
const allCodes = Object.keys(dshFailureNoticePolicy) as DshFailureCode[]

describe('DSH 报错的通知分层', () => {
  it('keeps task-level failures on their own task notice — never a second notification', () => {
    const taskCodes = allCodes.filter((code) => dshFailureNoticePolicy[code].layer === 'task')
    // 冷启动那三档（还没起好 / 没发出去 / 读不到回答）也是这一跑自己的事，不许升级成系统通知。
    expect(taskCodes).toEqual(['dsh-unauthorized', 'dsh-bot-not-found', 'dsh-route-not-found', 'dsh-handshake-headers-too-large', 'dsh-endpoint-method', 'dsh-bot-id-unresolved', 'dsh-not-ready', 'dsh-send-timeout', 'dsh-read-timeout', 'dsh-queue-timeout', 'dsh-run-timeout', 'dsh-run-not-started', 'dsh-run-failed', 'dsh-run-stopped', 'dsh-empty-output', 'dsh-output-truncated'])
    for (const code of taskCodes) {
      // 任务级永远不新开系统通知，也不自己额外推手机（它随任务自己那条通知走）。
      expect(dshFailureNoticePolicy[code].phone, code).toBe(false)
      expect(shouldSendDshSystemNotice({ code, date: '2026-12-05', alreadySentToday: [] }), code).toBe(false)
    }
  })

  it('gives the two system-level reasons all three surfaces — including the phone', () => {
    // 用户 21:46 原话「手机也要推送的」：额度用尽与 DSH 没在跑都必须进手机。
    for (const code of ['dsh-model-quota', 'dsh-unavailable'] as const) {
      expect(dshFailureNoticePolicy[code], code).toEqual({ layer: 'system', phone: true })
    }
  })

  it('sends one system notice per reason per day, however many runs fail', () => {
    const key = dshSystemNoticeKey('dsh-model-quota', '2026-12-05')
    expect(shouldSendDshSystemNotice({ code: 'dsh-model-quota', date: '2026-12-05', alreadySentToday: [] })).toBe(true)
    // 同一天已经发过：日报、复盘、解读再各挂一次也不再发（三次只一条）。
    expect(shouldSendDshSystemNotice({ code: 'dsh-model-quota', date: '2026-12-05', alreadySentToday: [key] })).toBe(false)
    expect(shouldSendDshSystemNotice({ code: 'dsh-model-quota', date: '2026-12-05', alreadySentToday: [key, key] })).toBe(false)
    // 换个原因、换一天都照发（去重键是「码 + 日期」）。
    expect(shouldSendDshSystemNotice({ code: 'dsh-unavailable', date: '2026-12-05', alreadySentToday: [key] })).toBe(true)
    expect(shouldSendDshSystemNotice({ code: 'dsh-model-quota', date: '2026-12-06', alreadySentToday: [key] })).toBe(true)
  })

  it('picks the notice code out of a port outcome, and leaves success alone', () => {
    expect(dshFailureCodeOf({ state: 'failed', runId: 'r', code: 'dsh-model-quota', retryable: false })).toBe('dsh-model-quota')
    expect(dshFailureCodeOf({ state: 'timeout', runId: 'r', code: 'dsh-run-timeout' })).toBe('dsh-run-timeout')
    expect(dshFailureCodeOf({ state: 'unavailable', code: 'dsh-unavailable' })).toBe('dsh-unavailable')
    expect(dshFailureCodeOf({ state: 'completed', runId: 'r', text: 'ok' })).toBeUndefined()
    expect(dshFailureCodeOf({ state: 'waiting-human', runId: 'r' })).toBeUndefined()
  })

  it('takes every sentence from the copy table — no code ever reaches the reader', () => {
    const zh = productText['zh-CN'].pages.intelligence.portal.analysisTimeline.dshFailure
    const en = productText['en-US'].pages.intelligence.portal.analysisTimeline.dshFailure
    for (const code of allCodes) {
      const segment = dshFailureCopySegment[code]
      const zhSentence = (zh as Record<string, string>)[segment]
      const enSentence = (en as Record<string, string>)[segment]
      expect(zhSentence, code).toBeTruthy()
      expect(enSentence, code).toBeTruthy()
      // 裸码不上屏：句子本身不许出现 dsh- 码。
      expect(zhSentence).not.toContain('dsh-')
      expect(enSentence).not.toContain('dsh-')
    }
  })
})
