import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import { currentCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import { WE_MEDIA_NOTIFICATION_EVENT_IDS, WE_MEDIA_PRODUCT_ID } from '../contracts/weMediaIdentity'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'

const dirs: string[] = []
afterEach(() => {
  setCandidateToolPort(undefined)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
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
      score: { audience: 5, hook: 3, wallet: 2, timing: 2, source: 3, writable: 3 }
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
