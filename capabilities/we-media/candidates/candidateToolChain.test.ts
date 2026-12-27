import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPostCandidateTools, setPostCandidateToolPorts } from '@platform/desktop/main/mcp/tools/postCandidateTools'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateMediaPort, type CandidateMediaPort } from './candidateMedia'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { runCandidateGateJob } from './candidateGateJob'
import { runCandidateExpiryJob } from './candidateExpiryJob'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { wireCandidateToolPorts } from './wireCandidateTools'

const NOW = 50_000_000_000
const HOUR = 3_600_000
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const IMAGE_REF = `${'a'.repeat(64)}.png`

const noLog = async () => undefined

function mediaPort(): CandidateMediaPort {
  return {
    downloadImage: async (url) => url.includes('fail')
      ? { state: 'failed', reasonCode: 'blocked-address' }
      : { state: 'stored', fileRef: IMAGE_REF, mime: 'image/png', byteLength: PNG.byteLength },
    readImage: async () => ({ state: 'ok', bytes: PNG, mime: 'image/png' }),
    readLink: async (url) => ({
      state: 'available', url, title: '链接标题', text: '链接正文文本',
      contentType: 'text/html', bytes: 18, truncated: false
    })
  }
}

function jobPortOf(store: ReturnType<typeof createPublishBoardStore>, enqueued: { count: number }): CandidateJobPort {
  return {
    enqueueGate: async () => { enqueued.count += 1 },
    hasInFlightGate: () => store.inFlightGateId() !== undefined,
    hasPendingGate: () => store.hasPendingGate(),
    claimNextGate: (sessionId) => store.claimNextPendingGate(sessionId),
    failGate: (failure) => store.failGateCandidate(failure),
    sweepGateTimeouts: (timeoutMs) => store.sweepTimedOutGates(timeoutMs),
    expireCandidates: () => store.expireCandidates().expired,
    pendingScoreCandidates: () => [],
    hasUnscoredCandidates: () => false,
    activeScoreBatch: () => undefined,
    createScoreBatch: () => undefined,
    discardScoreBatch: () => undefined,
    pendingTimelinessCandidates: () => [],
    hasPendingTimelinessCandidates: () => false,
    activeTimelinessBatch: () => undefined,
    createTimelinessBatch: () => undefined,
    discardTimelinessBatch: () => undefined
  }
}

function toolNamed(tools: ReturnType<typeof createPostCandidateTools>, name: string) {
  const tool = tools.find((item) => item.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  return tool
}

function structuredOf(result: Awaited<ReturnType<ReturnType<typeof createPostCandidateTools>[number]['call']>>): Record<string, unknown> {
  return (result.structuredContent ?? {}) as Record<string, unknown>
}

afterEach(() => {
  setPostCandidateToolPorts(null)
  setCandidateToolPort(undefined)
  setCandidateJobPort(undefined)
  setCandidateMediaPort(undefined)
})

describe('S3 工具端到端：submit → 初读作业 → read → decide → 池可见 → 到期移出', () => {
  it('文本/链接/图片经平台工具外壳入池，初读 accept/reject/failed+retry、session 校验、到期池消失、到期不叫醒', async () => {
    const database = new DatabaseSync(':memory:')
    const state = { now: NOW }
    const store = createPublishBoardStore(database, () => state.now)
    const enqueued = { count: 0 }
    setCandidateToolPort(createCandidateToolPort(store))
    setCandidateJobPort(jobPortOf(store, enqueued))
    setCandidateMediaPort(mediaPort())
    wireCandidateToolPorts()
    const tools = createPostCandidateTools({})
    const submit = toolNamed(tools, 'submit_post_candidate')
    const read = toolNamed(tools, 'read_post_candidate')
    const decide = toolNamed(tools, 'decide_post_candidate')
    const retry = toolNamed(tools, 'retry_post_candidate')
    const get = toolNamed(tools, 'get_post_candidate')

    // 1) 文本：ISO 时刻入参被解析；成功回执不是「未接线」。
    state.now += 1_000
    const textEventAt = new Date(NOW - HOUR).toISOString()
    const textPublishedAt = new Date(NOW - 30 * 60_000).toISOString()
    const textSubmit = await submit.call({
      pool: 'material', contentKind: 'text', text: '端到端素材正文',
      submittedBy: 'intelligence', submittedByLabel: '申猴',
      sourcePublishedAt: textPublishedAt, eventAt: textEventAt
    })
    expect(textSubmit.isError).not.toBe(true)
    const textId = String(structuredOf(textSubmit).candidateId)
    expect(structuredOf(textSubmit).status).toBe('pending_gate')
    expect(store.candidateDetail(textId)).toMatchObject({
      providerLabel: '申猴', eventAt: Date.parse(textEventAt),
      sourcePublishedAt: Date.parse(textPublishedAt)
    })

    // 2) 链接
    state.now += 1_000
    const linkSubmit = await submit.call({
      pool: 'view', contentKind: 'link', text: '观点原句', url: 'https://example.com/post', submittedBy: 'intelligence'
    })
    const linkId = String(structuredOf(linkSubmit).candidateId)
    expect(structuredOf(linkSubmit).status).toBe('pending_gate')

    // 3) 图片：经媒体端口下载落 blob（imageRef=内容寻址引用），候选仍 pending_gate。
    state.now += 1_000
    const imageSubmit = await submit.call({
      pool: 'material', contentKind: 'image', text: '', imageUrl: 'https://example.com/a.png', submittedBy: 'intelligence'
    })
    const imageId = String(structuredOf(imageSubmit).candidateId)
    expect(structuredOf(imageSubmit)).toMatchObject({ ok: true, imageState: 'stored', imageRef: IMAGE_REF })
    expect(store.candidateDetail(imageId)).toMatchObject({ status: 'pending_gate', imageState: 'stored', imageRef: IMAGE_REF })

    // 4) 初读作业叫醒（假 wake）：三条 pending 一次成批领取、一次叫醒列出整批（FIFO）。
    const wakes: Array<{ botName: string; text: string; idempotencyKey: string }> = []
    const wake = async (input: { botName: string; text: string; idempotencyKey: string }) => {
      wakes.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidateGateJob({ log: noLog }, { port: jobPortOf(store, enqueued), wake: wake as never })
    expect(wakes).toHaveLength(1)
    expect(wakes[0]!.botName).toBe('巳蛇 · 新闻编辑部')
    expect(wakes[0]!.text).toContain(`candidateId：${textId}`)
    expect(wakes[0]!.text).toContain(`candidateId：${linkId}`)
    expect(wakes[0]!.text).toContain(`candidateId：${imageId}`)
    expect(wakes[0]!.text.indexOf(textId)).toBeLessThan(wakes[0]!.text.indexOf(linkId))
    expect(wakes[0]!.text.indexOf(linkId)).toBeLessThan(wakes[0]!.text.indexOf(imageId))
    const firstSession = (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(textId) as { gate_session_id: string }).gate_session_id
    expect(wakes[0]!.text).toContain(firstSession)

    // 5) read：工具可调（非未接线），返回正文。
    const textRead = await read.call({ candidateId: textId, gateSessionId: firstSession })
    expect(textRead.isError).not.toBe(true)
    expect(structuredOf(textRead)).toMatchObject({
      ok: true, candidate: { id: textId, text: '端到端素材正文' },
      read: { text: 'available', link: { state: 'none' }, image: { state: 'none' } }
    })
    // 工具 get 也真实可调。
    const got = await get.call({ candidateId: textId })
    expect(structuredOf(got)).toMatchObject({ ok: true, candidate: { id: textId, status: 'pending_gate' } })

    // 6) session 不匹配 / 重复判定只一次成功。
    const wrong = await decide.call({
      candidateId: textId, gateSessionId: 'wrong', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none'
    })
    expect(wrong.isError).toBe(true)
    expect(structuredOf(wrong)).toMatchObject({ ok: false, reason: 'session-mismatch' })
    const accepted = await decide.call({
      candidateId: textId, gateSessionId: firstSession, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'duration', validityHours: 2, reason: '可以写'
    })
    expect(accepted.isError).not.toBe(true)
    expect(structuredOf(accepted)).toMatchObject({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    const duplicate = await decide.call({
      candidateId: textId, gateSessionId: firstSession, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none'
    })
    expect(duplicate.isError).toBeUndefined()
    expect(structuredOf(duplicate)).toEqual({ ok: true, status: 'pooled', idempotent: true })
    // S2 池读口可见（初读通过的真实候选）。
    expect(store.candidateBoard().pools.material.items.map((row) => row.id)).toContain(textId)

    // 7) 链接：同一批里已占用，直接用自己的 session read → reject；无需等下一轮叫醒。
    const linkSession = (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(linkId) as { gate_session_id: string }).gate_session_id
    expect(wakes[0]!.text).toContain(linkSession)
    const linkRead = await read.call({ candidateId: linkId, gateSessionId: linkSession })
    expect(structuredOf(linkRead)).toMatchObject({
      ok: true,
      read: { link: { state: 'available', title: '链接标题', text: '链接正文文本' } }
    })
    const rejected = await decide.call({
      candidateId: linkId, gateSessionId: linkSession, outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 },
      canWrite: 'unwritable', validityKind: 'none', reason: '不值'
    })
    expect(structuredOf(rejected)).toMatchObject({ ok: true, status: 'rejected' })
    const poolAfterReject = store.candidateBoard().pools.view.items
    expect(poolAfterReject.some((row) => row.id === linkId)).toBe(false)
    expect(store.candidateDetail(linkId)).toMatchObject({ status: 'rejected', statusReason: '不值' })

    // 8) 图片：同一批里已占用，read 返回 MCP image 内容块；failed → 重试回 pending_gate → 下一批再叫醒并 accept。
    const imageSession = (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(imageId) as { gate_session_id: string }).gate_session_id
    expect(wakes[0]!.text).toContain(imageSession)
    const imageRead = await read.call({ candidateId: imageId, gateSessionId: imageSession })
    expect(imageRead.isError).not.toBe(true)
    const imageBlock = imageRead.content.find((item) => item.type === 'image')
    expect(imageBlock).toMatchObject({ type: 'image', mimeType: 'image/png', data: Buffer.from(PNG).toString('base64') })
    expect(structuredOf(imageRead)).toMatchObject({ ok: true, read: { image: { state: 'available', mimeType: 'image/png' } } })
    const failed = await decide.call({
      candidateId: imageId, gateSessionId: imageSession, outcome: 'failed', reason: '读不到图'
    })
    expect(structuredOf(failed)).toMatchObject({ ok: true, status: 'gate_failed' })
    const retried = await retry.call({ candidateId: imageId, reason: '重试' })
    expect(retried.isError).not.toBe(true)
    expect(structuredOf(retried)).toMatchObject({ ok: true, status: 'pending_gate' })
    await runCandidateGateJob({ log: noLog }, { port: jobPortOf(store, enqueued), wake: wake as never })
    expect(wakes).toHaveLength(2)
    expect(wakes[1]!.text).toContain(`candidateId：${imageId}`)
    const retrySession = (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(imageId) as { gate_session_id: string }).gate_session_id
    const imageAccepted = await decide.call({
      candidateId: imageId, gateSessionId: retrySession, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'duration', validityHours: 1, reason: '可写'
    })
    expect(structuredOf(imageAccepted)).toMatchObject({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
    expect(store.candidateBoard().pools.material.items.map((row) => row.id)).toContain(imageId)

    // 9) 到期作业：pooled 到期 → expired，池读口消失；全程不叫醒（wake 次数不变）。
    state.now += 2 * HOUR
    await runCandidateExpiryJob({ log: noLog }, { port: jobPortOf(store, enqueued) })
    expect(wakes).toHaveLength(2)
    expect(store.candidateDetail(textId)).toMatchObject({ status: 'expired' })
    expect(store.candidateDetail(imageId)).toMatchObject({ status: 'expired' })
    const poolAfterExpiry = store.candidateBoard().pools
    expect(poolAfterExpiry.material.items.some((row) => row.id === textId)).toBe(false)
    expect(poolAfterExpiry.material.items.some((row) => row.id === imageId)).toBe(false)
    // 初读不写候选仍不进池；详情留痕保留。
    expect(poolAfterExpiry.view.items.some((row) => row.id === linkId)).toBe(false)
    expect(store.candidateDetail(linkId)).toMatchObject({ status: 'rejected' })
  })
})
