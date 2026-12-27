import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { DatabaseSync } from 'node:sqlite'

import { currentCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import { WE_MEDIA_NOTIFICATION_EVENT_IDS, WE_MEDIA_PRODUCT_ID } from '../contracts/weMediaIdentity'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'

const dirs: string[] = []
afterEach(() => {
  setCandidateToolPort(undefined)
  resetHallStreamForTests()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

describe('§9.48.3 通知接线', () => {
  it('wirePostAskBotWorkflow 把高分通知补上事件 id 与 producerId 后交既有 submitNotification 出口', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-askbot-high-'))
    dirs.push(dataDir)
    const calls: NotificationSubmitRequest[] = []
    wirePostAskBotWorkflow({
      workLog: { appendWorkLog: () => 'written', detail: () => ({ items: [] }), list: () => ({ items: [] }), statusSummary: () => ({}) } as never,
      dataDir,
      submitNotification: async (request) => { calls.push(request) }
    })
    const port = currentCandidateToolPort()
    expect(port).toBeDefined()
    const submitted = port!.submitCandidate({
      pool: 'view', contentKind: 'text', text: '高分观点正文', title: '高分观点',
      sourceLabel: '来源', providerKind: 'agent', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊',
      sourceKind: 'analysis', sourceRef: 'analysis-run:run-wire', idempotencyKey: 'wire-high-1'
    })
    if (!submitted.ok) throw new Error(submitted.detail)
    const read = openSqliteDatabase(join(dataDir, 'publish-board.sqlite'))
    read.prepare("update we_media_candidate set gate_session_id = 'sess-wire-high', gate_claimed_at = ? where id = ?")
      .run(Date.now(), submitted.candidate.id)
    read.close()
    expect(port!.decideCandidate({
      candidateId: submitted.candidate.id, sessionId: 'sess-wire-high', outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 8, reason: '有判断有失效条件',
      score: { money: 2, figure: 3, drama: 3, timing: 2, evidence: 3, audience: 4 }
    })).toMatchObject({ ok: true, status: 'pooled', firstGateDecision: true })
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      eventTypeId: WE_MEDIA_NOTIFICATION_EVENT_IDS.candidateHighScore,
      producerId: WE_MEDIA_PRODUCT_ID,
      dedupeVars: { builder: 'template', vars: { candidateId: submitted.candidate.id } },
      bodyVariant: 'view',
      bodyParams: { score: '85', headline: '高分观点', source: '来源', why: '有判断有失效条件' },
      actions: []
    })
    expect(calls[0]!.eventTypeId).toBe('market-intelligence.we-media.candidate-high-score')
    expect('namespace' in calls[0]!).toBe(false)
    expect('deliver' in calls[0]!).toBe(false)
  })
})

describe('§9.51.5 启动补推接线', () => {
  it('wirePostAskBotWorkflow 装配后扫到 Form A 修复记录：经成稿通知提交口补推一次并写回 readyPush', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-askbot-correction-'))
    dirs.push(dataDir)
    const workLog = createWorkLogStoreCore(new DatabaseSync(':memory:'))
    const workKey = 'postgen:巳蛇 · 生成帖子 · Lido Assists Launchnodes… 10:25:35@2026-12-27T02:25:35.092Z'
    workLog.appendWorkLog({
      workKey, revision: 21, actorKey: 'zodiac-snake', eventKind: 'work', status: 'succeeded',
      occurredAt: '2026-12-27T02:54:36.269Z', recordedAt: '2026-12-27T02:54:36.269Z',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: { object: '关于〈Lido〉的帖子' },
      detailRef: { groupName: '巳蛇 · 生成帖子 · Lido Assists Launchnodes… 10:25:35' },
      payload: {
        kind: 'post-generation',
        post: { title: 'Lido 帮 Launchnodes 退 1,144 个验证者，stETH 年化收益少约 9 个基点', body: '稿'.repeat(240) },
        correction: { kind: 'finish-snapshot-missing-final', fromRevision: 20 },
        detail: '已完成 · 成稿（待发送）'
      }
    } as never)
    const calls: NotificationSubmitRequest[] = []
    wirePostAskBotWorkflow({
      workLog,
      dataDir,
      submitNotification: async (request) => { calls.push(request) }
    })
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      eventTypeId: WE_MEDIA_NOTIFICATION_EVENT_IDS.postGenerationResult,
      producerId: WE_MEDIA_PRODUCT_ID
    })
    const latest = workLog.detail(workKey).items.at(-1)
    expect(latest?.revision).toBe(22)
    expect((latest?.payload as Record<string, unknown> | undefined)?.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
  })
})
