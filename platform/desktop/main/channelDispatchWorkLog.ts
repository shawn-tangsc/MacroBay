/**
 * 频道应答接入统一工作记录（2026-12-18）：一次入站应答一条「祖师爷 · 频道应答」任务。
 *
 * 记录只写产品/能力都走的公共入口 `recordWork`（产品 store 装配期配置好运行时）；
 * 标题键是产品文案表里的键（行里只存键，不存句子）；失败/取消把原因码与读者那句原因放进 payload。
 * `channel_dispatch_runs` 是值班台账，照旧保留——两者各自一份事实，不互相代替。
 */
import { recordWork } from '@platform/agent-hall'
import { WORK_LOG_FIXED_ROLE_KEYS } from '@platform/i18n/workLogFixedRoleCopy'

import type { ChannelDispatchWorkLogPort } from '../../channels/channelDispatchWorkLogPort'

export const CHANNEL_DISPATCH_WORK_LOG_TITLE_KEY = WORK_LOG_FIXED_ROLE_KEYS.channelReply
export const CHANNEL_DISPATCH_WORK_LOG_ACTOR = 'channel-bot'

export function channelDispatchWorkKey(dispatchId: string): string {
  return `channel:${dispatchId}`
}

export function createChannelDispatchWorkLog(
  log?: (event: string, fields: Record<string, unknown>) => void
): ChannelDispatchWorkLogPort {
  const write = (
    dispatchId: string,
    event: 'finish' | 'fail' | 'stop' | 'start',
    payload?: Readonly<Record<string, unknown>>
  ): void => {
    try {
      recordWork({
        workKey: channelDispatchWorkKey(dispatchId),
        actorId: CHANNEL_DISPATCH_WORK_LOG_ACTOR,
        event,
        occurredAt: new Date().toISOString(),
        titleKey: CHANNEL_DISPATCH_WORK_LOG_TITLE_KEY,
        ...(payload === undefined ? {} : { payload })
      })
    } catch (error) {
      log?.('channel.work-log.write-failed', {
        dispatchId,
        event,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return Object.freeze({
    begin: (dispatchId) => write(dispatchId, 'start'),
    finish: (dispatchId) => write(dispatchId, 'finish'),
    fail: (dispatchId, reason, detail) =>
      write(dispatchId, 'fail', detail === undefined ? { reason } : { reason, detail }),
    stop: (dispatchId, reason, detail) =>
      write(dispatchId, 'stop', detail === undefined ? { reason } : { reason, detail })
  })
}
