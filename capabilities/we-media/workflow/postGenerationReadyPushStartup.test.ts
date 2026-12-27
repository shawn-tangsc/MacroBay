import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import {
  forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup
} from '@platform/channels/channelPostDeliveryOnce'

import { registerPostAgentDirectory } from '../agents/agentDirectory'
import type { PostNotificationDraft } from './postGenerationNotifier'
import { pushCorrectionReadyOnStartup } from './postGenerationReadyPushStartup'

const TITLE = 'Lido 帮 Launchnodes 退 1,144 个验证者，stETH 年化收益少约 9 个基点'
const BODY = [
  '12 月 23 日，节点运营商 Launchnodes 披露基础设施被入侵，启动调查后几分钟内关停了可能受影响的验证者设施；Lido 正协助它有序退出 1,144 个验证者（覆盖 259,600 ETH），其中 182,900 ETH 目前离线。',
  '离线规模看着吓人，可对你这种拿着 stETH 吃质押收益的人，怕的是兑付出事和罚没——这两样都没撞上：协议与智能合约未受影响，也没有密钥被访问或罚没风险上升的证据。真正挨的一刀在收益上：约 17 天迁移期里预计损失约 421 ETH 奖励，stETH 年化收益预计从约 2.3% 的基线被压低约 9 个基点，其它收益因素还可能部分抵消。',
  '所以这条不构成动 stETH 仓位的理由：不加、不减、不换——它成立靠的是协议与合约没受影响、罚没风险没有上升这两条。',
  '接下来这段迁移窗，倾向还是不动：盯迁移能否按期完成，以及这份拖累有没有被其它收益抵掉。',
  '最终损失核定后 Launchnodes 那笔补偿落没落袋，才是这笔收益账见分晓的时候。'
].join('\n\n')

registerPostAgentDirectory([
  { agentId: 'zodiac-snake', title: '巳蛇 · 新闻编辑部', en: 'Snake', zh: '巳蛇', emoji: '🐍' }
])
configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

afterEach(() => {
  forgetPostDeliveryOnceForTest()
  setPersistedPostPublishedLookup(undefined)
  resetHallStreamForTests()
})

function seeded(): { store: WorkLogStoreCore; workKeyOf: (key: string) => string } {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStoreCore(db)
  const workKeyOf = (key: string): string => `postgen:correction-${key}@2026-12-27T02:25:35.092Z`
  return { store, workKeyOf }
}

function seedRecord(
  store: WorkLogStoreCore,
  workKey: string,
  overrides: Readonly<{ status?: string; payload?: Record<string, unknown> }> = {}
): void {
  store.appendWorkLog({
    workKey,
    revision: 1,
    actorKey: 'zodiac-snake',
    eventKind: 'work',
    status: overrides.status ?? 'succeeded',
    occurredAt: '2026-12-27T02:54:36.269Z',
    recordedAt: '2026-12-27T02:54:36.269Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈Lido Assists Launchnodes in Exiting 1,144 Validators Covering 259,600 ETH〉的帖子' },
    detailRef: { groupName: '巳蛇 · 生成帖子 · Lido Assists Launchnodes… 10:25:35' },
    payload: overrides.payload ?? {
      kind: 'post-generation',
      post: { title: TITLE, body: BODY },
      correction: { kind: 'finish-snapshot-missing-final', fromRevision: 20 },
      detail: '已完成 · 成稿（待发送）'
    }
  } as never)
}

function latestOf(store: WorkLogStoreCore, workKey: string): Record<string, unknown> {
  return store.detail(workKey).items.at(-1) as unknown as Record<string, unknown>
}

describe('§9.51.5 启动补推：仅 Form A 修复记录、只推一次、失败不重试', () => {
  it('只推一次：真实终审修复记录走既有成稿推手机出口，按 sent 追加同一 workKey 一版 succeeded 记录', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('once')
    seedRecord(store, workKey)
    const calls: PostNotificationDraft[] = []
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      push: async (draft) => { calls.push(draft) },
      log: () => {}
    })
    expect(appended).toEqual([workKey])
    expect(calls).toHaveLength(1)
    const rendered = calls[0]!.rendered as Record<string, { body: string }>
    expect(rendered['zh-CN']!.body).toContain(TITLE)
    expect(rendered['zh-CN']!.body).toContain('182,900 ETH')
    const items = store.detail(workKey).items
    expect(items).toHaveLength(2)
    const latest = latestOf(store, workKey)
    expect(latest.status).toBe('succeeded')
    const payload = latest.payload as Record<string, unknown>
    expect(payload.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
    expect(typeof (payload.readyPush as { at?: unknown }).at).toBe('string')
    expect(payload.post).toMatchObject({ title: TITLE, body: BODY })
    expect(payload.correction).toMatchObject({ kind: 'finish-snapshot-missing-final', fromRevision: 20 })
    expect(readHallLines().some((line) => line.text.includes('已推送手机'))).toBe(true)
  })

  it('§9.55 收口误判修复记录（final-ready-auto-failed）同样补推一次；其它 correction.kind 不推', async () => {
    const { store, workKeyOf } = seeded()
    const corrected = workKeyOf('auto-failed-corrected')
    seedRecord(store, corrected, {
      payload: {
        kind: 'post-generation',
        post: { title: TITLE, body: BODY },
        correction: { kind: 'final-ready-auto-failed', fromRevision: 22 },
        detail: `成稿（待发送）：${TITLE}`
      }
    })
    const other = workKeyOf('other-correction')
    seedRecord(store, other, {
      payload: {
        kind: 'post-generation',
        post: { title: TITLE, body: BODY },
        correction: { kind: 'title-final-review-comment', fromRevision: 2 },
        detail: `成稿（待发送）：${TITLE}`
      }
    })
    const calls: PostNotificationDraft[] = []
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      push: async (draft) => { calls.push(draft) },
      log: () => {}
    })
    expect(appended).toEqual([corrected])
    expect(calls).toHaveLength(1)
    expect(latestOf(store, corrected).status).toBe('succeeded')
    expect((latestOf(store, corrected).payload as Record<string, unknown>).readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
    expect(store.detail(other).items).toHaveLength(1)
  })

  it('第二次 0 推：已有 readyPush 的修复记录启动扫描跳过，记录与推送都不再增加', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('second')
    seedRecord(store, workKey)
    let calls = 0
    const push = async (): Promise<void> => { calls += 1 }
    await pushCorrectionReadyOnStartup({ workLog: store, push, log: () => {} })
    expect(calls).toBe(1)
    expect(store.detail(workKey).items).toHaveLength(2)
    const again = await pushCorrectionReadyOnStartup({ workLog: store, push, log: () => {} })
    expect(again).toEqual([])
    expect(calls).toBe(1)
    expect(store.detail(workKey).items).toHaveLength(2)
  })

  it('普通 ready 0 推：没有 correction 标记的 succeeded 记录不推、不追加', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('normal')
    seedRecord(store, workKey, {
      payload: {
        kind: 'post-generation',
        post: { title: TITLE, body: BODY },
        detail: '已完成 · 成稿（待发送）'
      }
    })
    let calls = 0
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      push: async () => { calls += 1 },
      log: () => {}
    })
    expect(appended).toEqual([])
    expect(calls).toBe(0)
    expect(store.detail(workKey).items).toHaveLength(1)
    expect((latestOf(store, workKey).payload as Record<string, unknown>).readyPush).toBeUndefined()
  })

  it('已发布 0 推：修复记录对应帖子已发布时跳过', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('published')
    seedRecord(store, workKey)
    markPostPublished(workKey)
    let calls = 0
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      push: async () => { calls += 1 },
      log: () => {}
    })
    expect(appended).toEqual([])
    expect(calls).toBe(0)
    expect(store.detail(workKey).items).toHaveLength(1)
  })

  it('失败不重试：推送失败如实记 failed + reason，下次启动因已有 readyPush 不再推', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('failed')
    seedRecord(store, workKey)
    let calls = 0
    const push = async (): Promise<void> => { calls += 1; throw new Error('channel-down') }
    const appended = await pushCorrectionReadyOnStartup({ workLog: store, push, log: () => {} })
    expect(appended).toEqual([workKey])
    expect(calls).toBe(1)
    const payload = latestOf(store, workKey).payload as Record<string, unknown>
    expect(payload.readyPush).toMatchObject({ state: 'failed', channel: 'phone', reason: 'channel-down' })
    expect(store.detail(workKey).items).toHaveLength(2)
    const again = await pushCorrectionReadyOnStartup({ workLog: store, push, log: () => {} })
    expect(again).toEqual([])
    expect(calls).toBe(1)
    expect(store.detail(workKey).items).toHaveLength(2)
  })

  it('无端口不推：submitNotification 未提供时跳过，不追加假 no-channel', async () => {
    const { store, workKeyOf } = seeded()
    const workKey = workKeyOf('no-port')
    seedRecord(store, workKey)
    const logEvents: string[] = []
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      log: (_level, event) => { logEvents.push(event) }
    })
    expect(appended).toEqual([])
    expect(store.detail(workKey).items).toHaveLength(1)
    expect((latestOf(store, workKey).payload as Record<string, unknown>).readyPush).toBeUndefined()
    expect(logEvents).toContain('post-ready-push-correction-skipped')
  })

  it('缺 post / 非 succeeded 不推：没有成品或最新版不是 succeeded 的修复记录跳过', async () => {
    const { store, workKeyOf } = seeded()
    const missingPost = workKeyOf('missing-post')
    seedRecord(store, missingPost, {
      payload: {
        kind: 'post-generation',
        correction: { kind: 'finish-snapshot-missing-final', fromRevision: 20 },
        detail: '已完成 · 成稿（待发送）'
      }
    })
    const failedStatus = workKeyOf('failed-status')
    seedRecord(store, failedStatus, {
      status: 'failed',
      payload: {
        kind: 'post-generation',
        post: { title: TITLE, body: BODY },
        correction: { kind: 'finish-snapshot-missing-final', fromRevision: 20 },
        detail: '已完成 · 成稿（待发送）'
      }
    })
    let calls = 0
    const appended = await pushCorrectionReadyOnStartup({
      workLog: store,
      push: async () => { calls += 1 },
      log: () => {}
    })
    expect(appended).toEqual([])
    expect(calls).toBe(0)
    expect(store.detail(missingPost).items).toHaveLength(1)
    expect(store.detail(failedStatus).items).toHaveLength(1)
  })
})
