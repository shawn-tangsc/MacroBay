import { describe, expect, it } from 'vitest'

import type { PostRunSource } from '../../../../../contracts/postRunSource'
import type { WorkLogDetail, WorkLogListItem } from '../../../../../service/intelligence/store/workLogStore'
import { buildPostRunDetail } from './postRunDetailModel'
import { accountConflictOf, hasPostOf, latestWorkLogItemOf, postConclusionOf, runConclusionOf } from '../../../../../service/intelligence/askbot/postRunOutcome'

/**
 * 一处结论、两个读口（用户 2026-12-12 定）：殿列表行与抽屉必须由**同一个投影**出结论。
 *
 * 这条用例是那条守卫：账上 `published + sent`、工作记录写 `failed` 时，
 * `runConclusionOf` 与抽屉 `buildPostRunDetail().outcome` 必须同答「成」；谁分叉出第二套判断就红。
 */
const item = (status: string): WorkLogListItem => ({
  seq: 1, workKey: 'askbot:run-x', revision: 1, actorKey: 'zodiac-snake', moduleId: null,
  eventKind: 'post-run', status, titleKey: 'k', titleParams: {}, occurredAt: '2026-12-12T21:35:00.000Z',
  recordedAt: '2026-12-12T21:35:00.000Z', bodyState: 'ok', detailRef: {}
} as unknown as WorkLogListItem)

const detailOf = (status: string): WorkLogDetail => ({ workKey: 'askbot:run-x', items: [item(status)], bodyState: 'ok' })

const source = (published: boolean, sent: boolean): PostRunSource => ({
  post: {
    postId: 'p1', groupName: 'g', groupFallback: 0,
    state: published ? 'published' : 'rejected', boardState: published ? 'published' : 'not-published',
    currentVersion: 1,
    version: { version: 1, title: 't', bodyText: 'b', contentHash: 'h', writer: 'zodiac-snake', writerFallback: 0 },
    evidence: []
  },
  traces: {},
  attempts: sent ? [{ postId: 'p1', version: 1, channelId: 'telegram', attemptNo: 1, result: 'sent', at: Date.UTC(2026, 11, 12, 13, 35) }] : []
} as unknown as PostRunSource)

describe('结论投影：殿行与抽屉同源', () => {
  it('账上已发出、工作记录写失败：两处都是「成」，且都标冲突', () => {
    const source0 = source(true, true)
    const detail = detailOf('failed')
    expect(runConclusionOf({ account: source0 })).toBe('ok')
    expect(buildPostRunDetail(detail, source0).outcome).toBe('ok')
    expect(accountConflictOf({ account: source0, workLogStatus: 'failed' })).toBe(true)
    expect(buildPostRunDetail(detail, source0).conflict).toBe(true)
  })

  it('账上已发布但没投递：两处都是「稿成未投递」，不算失败', () => {
    const source0 = source(true, false)
    const detail = detailOf('failed')
    expect(runConclusionOf({ account: source0 })).toBe('partial')
    expect(buildPostRunDetail(detail, source0).outcome).toBe('partial')
    // 账说「稿已成」、记录说失败，同样是两源打架——结论仍以账为准。
    expect(accountConflictOf({ account: source0, workLogStatus: 'failed' })).toBe(true)
  })

  it('没有账：投影交给调用方退回工作记录，不自己猜', () => {
    expect(runConclusionOf({ account: null })).toBeNull()
    expect(runConclusionOf({ account: undefined })).toBeNull()
    expect(buildPostRunDetail(detailOf('failed'), null).outcome).toBe('fail')
  })
})

describe('成品判据补一条（真机 1984：稿已发出、post 空）', () => {
  it('payload.post 空但 delivery.state=sent → 算成稿成功，不是「成稿未成」', () => {
    expect(hasPostOf({ post: { title: '', body: '' }, delivery: { state: 'sent' } })).toBe(true)
    expect(postConclusionOf({ payload: { post: {}, delivery: { state: 'sent' } }, status: 'failed' })).toBe('ok')
  })

  it('两样都没有 → 才是「成稿未成」', () => {
    expect(hasPostOf({ post: {}, delivery: { state: 'failed' } })).toBe(false)
    expect(postConclusionOf({ payload: { post: {}, delivery: { state: 'no-channel' } }, status: 'failed' })).toBe('fail')
  })

  it('有正文、投递失败 → 仍算成稿成功（两条轴分开）', () => {
    expect(postConclusionOf({ payload: { post: { body: '正文' }, delivery: { state: 'failed' } }, status: 'failed' })).toBe('ok')
  })
})

describe('最新一版：按 revision 取最大，同 revision 取 seq 最大（抽屉与殿行读同一版）', () => {
  it('12 版 running、14 版 failed → 取 14 版；同 revision 取 seq 更大', () => {
    const older = { ...item('running'), revision: 12, seq: 100 }
    const newer = { ...item('failed'), revision: 14, seq: 101 }
    expect(latestWorkLogItemOf([older, newer])?.status).toBe('failed')
    const sameA = { ...item('running'), revision: 14, seq: 200 }
    const sameB = { ...item('failed'), revision: 14, seq: 201 }
    expect(latestWorkLogItemOf([sameB, sameA])?.seq).toBe(201)
  })
})
