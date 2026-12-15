import { afterEach, describe, expect, it } from 'vitest'

import {
  postRevisionDraftOf,
  recordPostRevisionDelivery,
  setPostRevisionDraftReader,
  setPostRevisionDeliveryRecorder
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import { registerPostRecordReader } from './registerPostRecordReader'

/**
 * 改版投递轴（2026-12-15 06:40 真机）：publish_revision 一进来就回「这一版已经发过了」，
 * 第 43 版根本没发、频道什么都没有。根因是它把 `payload.delivery`（**原帖**的投递轴，
 * 41 版起就是 sent）当成了这一版改版的投递结果。
 *
 * 判据：① 原帖 sent 不能拦改版；② 只认**当前这一版**的改版投递；③ 写改版投递不动原帖那一份。
 */
const WORK_KEY = 'postgen:群甲@t'

type Row = { workKey: string; revision: number; payload: Record<string, unknown> }

const rowOf = (revision: number, payload: Record<string, unknown>): Row & Record<string, unknown> => ({
  workKey: WORK_KEY,
  revision,
  payload,
  actorKey: 'zodiac-snake',
  eventKind: 'ai-action',
  status: 'succeeded',
  occurredAt: '2026-12-15T00:00:00.000Z',
  recordedAt: '2026-12-15T00:00:00.000Z',
  titleKey: 'k',
  titleParams: {},
  detailRef: { roomId: 'room-1', groupName: '巳蛇 · 生成帖子 · 某新闻 04:47:12' }
})

const storeOf = (rows: Row[]) => {
  const appended: Row[] = []
  return {
    appended,
    detail: () => ({ items: [...rows].sort((left, right) => left.revision - right.revision) }),
    appendWorkLog: (entry: Row) => { rows.push(entry); appended.push(entry); return entry }
  }
}

/** 原帖那一份投递：41 版起就是 sent（这就是误拦改版的来源）。 */
const POST_DELIVERY = { state: 'sent', channel: 'phone', at: '2026-12-14T21:02:55.000Z' }

const recordOf = (revision: number, extra: Record<string, unknown> = {}): Row => rowOf(revision, {
  post: { title: '完了完了，9 点前不减仓', body: '今早 8:30 前还不动…' },
  revise: { version: revision, readerFeedback: '给我加表情' },
  reviseChannel: { conversationKey: 'conv-777' },
  delivery: { ...POST_DELIVERY },
  ...extra
})

afterEach(() => {
  setPostRevisionDraftReader(undefined)
  setPostRevisionDeliveryRecorder(undefined)
})

describe('改版投递轴：原帖 sent 不能拦改版', () => {
  it('原帖 payload.delivery=sent、这一版还没发改版 → delivered=false（改前红：判成已发过）', () => {
    const store = storeOf([recordOf(43)])
    registerPostRecordReader({ workLog: store as never })
    const draft = postRevisionDraftOf(WORK_KEY)
    expect(draft?.version).toBe(43)
    expect(draft?.conversationKey).toBe('conv-777')
    expect(draft?.delivered).toBe(false)
  })

  it('这一版发改成功之后才 delivered=true（改版投递记在 revise.delivery 里，带版本号）', () => {
    const store = storeOf([recordOf(43)])
    registerPostRecordReader({ workLog: store as never })
    recordPostRevisionDelivery(WORK_KEY, 'sent')
    const latestPayload = store.appended.at(-1)!.payload
    expect(latestPayload.revise).toMatchObject({ delivery: { state: 'sent', channel: 'phone', version: 43 } })
    // 原帖那份投递轴一个字没动。
    expect(latestPayload.delivery).toEqual(POST_DELIVERY)
    expect(postRevisionDraftOf(WORK_KEY)?.delivered).toBe(true)
  })

  it('旧版本发过不算当前版本已发（43 发过、现在是 44 → 还能发）', () => {
    const store = storeOf([recordOf(44, {
      revise: { version: 44, delivery: { state: 'sent', channel: 'phone', version: 43, at: 't' } }
    })])
    registerPostRecordReader({ workLog: store as never })
    expect(postRevisionDraftOf(WORK_KEY)?.delivered).toBe(false)
  })

  it('投递失败记 failed 也只写改版那份（不把原帖 sent 改成 failed）', () => {
    const store = storeOf([recordOf(43)])
    registerPostRecordReader({ workLog: store as never })
    recordPostRevisionDelivery(WORK_KEY, 'failed', 'active-dispatch')
    const latestPayload = store.appended.at(-1)!.payload
    expect(latestPayload.revise).toMatchObject({ delivery: { state: 'failed', version: 43, reason: 'active-dispatch' } })
    expect(latestPayload.delivery).toEqual(POST_DELIVERY)
    expect(postRevisionDraftOf(WORK_KEY)?.delivered).toBe(false)
  })
})
