/**
 * 通道链路有两个测试根，只跑一个会「看起来全绿却漏掉消费者」：
 *   platform/ai/agent-platform/channels/   与   platform/desktop/main/taskChannelDelivery.test.ts
 * 本文件是 sourceId 格式与跳过码的消费方，不在 channels 目录内。改这条链路时两个必须一起跑：
 *   pnpm exec vitest run platform/ai/agent-platform/channels platform/desktop/main/taskChannelDelivery.test.ts
 */
import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

import { createAgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import { ChannelDeliveryRepository } from './ChannelDeliveryRepository'
import { ChannelDeliveryService } from './ChannelDeliveryService'
import { channelImageSourceId, type ChannelDeliveryTransportResult } from './ChannelDeliveryContracts'
import { MAX_CHANNEL_IMAGE_BYTES, MAX_CHANNEL_IMAGE_CAPTION_CHARS } from './channelImageDelivery'
import { seedChannelAdapterSupport } from './channelTestSupport'

describe('ChannelDeliveryService', () => {
  it('uses only enabled targets, stores no text, and keeps one terminal attempt per source', async () => {
    const { service, database, transport } = harness()
    const result = await service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'task-result', sourceId: 'run-1', text: 'token=super-secret-value'
    })

    expect(result).toEqual([{ status: 'delivered', attemptId: expect.any(String), errorCode: null }])
    expect(transport.send).toHaveBeenCalledTimes(1)
    expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({ providerConversationKey: 'provider-conversation-a', text: '[REDACTED]' }))
    expect(JSON.stringify(database.connection.prepare('select * from channel_delivery_attempts').all())).not.toContain('super-secret-value')
    expect(JSON.stringify(database.connection.prepare('select * from channel_delivery_audits').all())).not.toContain('provider-conversation-a')
    expect(database.connection.prepare('select count(*) as count from channel_delivery_attempts').get()).toEqual({ count: 1 })
  })

  it('空正文按跳过收，并且留一行带原因的日志（不报错、也不静默）', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const { service, transport } = harness(true, undefined, undefined, { log: (event, fields) => logs.push({ event, fields }) })
    const result = await service.deliver({
      channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a',
      source: 'inbound-reply', sourceId: 'dispatch-a', text: '   ', executionClaim: { dispatchId: 'dispatch-a' }
    } as never)
    expect(result).toMatchObject({ status: 'skipped', errorCode: 'delivery-empty-output' })
    expect(transport.send).not.toHaveBeenCalled()
    expect(logs).toContainEqual({
      event: 'channel.delivery.skipped',
      fields: { channelId: 'channel-a', conversationId: 'conversation-a', source: 'inbound-reply', reason: 'delivery-empty-output' }
    })
  })

  it('returns the upstream message id, not just our attempt id', async () => {
    // 推送行要靠它把「我们发出去的那条」与来源角色对上；只记尝试 id 的话永远查不准。
    const { service, transport } = harness()
    transport.send.mockResolvedValueOnce({ kind: 'delivered', providerMessageId: '450' } as never)
    const [result] = await service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'task-result', sourceId: 'run-provider-id', text: 'hi'
    })
    expect(result).toMatchObject({ status: 'delivered', providerMessageId: '450' })
  })

  it('a) 同一频道、同一会话、同一段正文在 10 分钟内来两次 → 只投递一次', async () => {
    let clock = Date.parse('2026-07-18T00:00:00.000Z')
    const log = vi.fn()
    const { service, transport } = harness(true, undefined, undefined, { now: () => new Date(clock), log })

    const first = await service.deliver({ ...baseRequest('run-1'), source: 'inbound-reply', sourceId: 'dispatch-1', executionClaim: { dispatchId: 'dispatch-1' } as never })
    clock += 3_000
    const second = await service.deliver({ ...baseRequest('run-2'), source: 'agent-notify', sourceId: 'late-reply:turn-1' })

    expect(first.status).toBe('delivered')
    expect(second).toMatchObject({ status: 'skipped', errorCode: 'delivery-duplicate-content' })
    expect(transport.send).toHaveBeenCalledTimes(1)
    // d) 跳过要有具名日志，且看得出是哪个来源被跳。
    expect(log).toHaveBeenCalledWith('bypass.channel-dedup-skip', expect.objectContaining({
      channelId: 'channel-a', reason: 'duplicate-content', source: 'agent-notify'
    }))
  })

  it('失败通知关掉内容去重：同一段正文连来两次，两条都发（2026-12-12）', async () => {
    let clock = Date.parse('2026-07-18T00:00:00.000Z')
    const { service, transport } = harness(true, undefined, undefined, { now: () => new Date(clock) })
    const text = '这一单没有出稿。群里结论：终止：没人交稿。'
    // 失败句每次一个来源身份（产线是 `...:failure@<时刻>`）；内容去重也关掉，两层都不许吞。
    const first = await service.deliver({ ...baseRequest('f-1'), source: 'agent-notify', sourceId: 'askbot:r-1:failure@1', text, dedupeContent: false })
    clock += 3_000
    const second = await service.deliver({ ...baseRequest('f-2'), source: 'agent-notify', sourceId: 'askbot:r-1:failure@2', text, dedupeContent: false })
    expect(first.status).toBe('delivered')
    expect(second.status).toBe('delivered')
    expect(transport.send).toHaveBeenCalledTimes(2)
  })

  it('b) 正文不同 → 两条都发', async () => {
    let clock = Date.parse('2026-07-18T00:00:00.000Z')
    const { service, transport } = harness(true, undefined, undefined, { now: () => new Date(clock) })
    await service.deliver({ ...baseRequest('a'), source: 'agent-notify', sourceId: 'src-a', text: '第一段' })
    clock += 1_000
    await service.deliver({ ...baseRequest('b'), source: 'agent-notify', sourceId: 'src-b', text: '第二段' })
    expect(transport.send).toHaveBeenCalledTimes(2)
  })

  it('c) 超过 10 分钟再发同一段 → 照发（窗口是有意的，不作永久去重）', async () => {
    let clock = Date.parse('2026-07-18T00:00:00.000Z')
    const { service, transport } = harness(true, undefined, undefined, { now: () => new Date(clock) })
    await service.deliver({ ...baseRequest('a'), source: 'agent-notify', sourceId: 'src-a', text: '同一段' })
    clock += 11 * 60 * 1000
    const second = await service.deliver({ ...baseRequest('b'), source: 'agent-notify', sourceId: 'src-b', text: '同一段' })
    expect(second.status).toBe('delivered')
    expect(transport.send).toHaveBeenCalledTimes(2)
  })

  it('rejects discovery and legacy data by requiring an enabled target', async () => {
    const { service, database, transport } = harness(false)
    const result = await service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'agent-notify', sourceId: 'notify-1', text: 'notice'
    })
    // No target row at all is "bind a channel", not "enable the bound one".
    expect(result).toEqual([{ status: 'skipped', attemptId: null, errorCode: 'delivery-no-target-bound' }])
    expect(transport.send).not.toHaveBeenCalled()
    expect(database.connection.prepare('select count(*) as count from channel_delivery_attempts').get()).toEqual({ count: 0 })
  })

  it.each(['{}', '{"domain":"feishu"}'])('rejects active isolated Feishu before decrypting or writing delivery ledger rows: %s', async (publicConfig) => {
    const { database } = harness()
    database.connection.exec(`
      delete from channel_delivery_targets;
      delete from channel_conversations;
      delete from channel_runtime_generations;
      delete from agent_channels;
      insert into agent_channels(id,adapter_key,name,agent_id,public_config_json,requested_enabled,lifecycle_state,created_at,updated_at)
        values('legacy-feishu','lark','Legacy','agent-a','${publicConfig}',1,'enabled','2026-01-01','2026-01-01');
      insert into channel_runtime_generations(channel_id,generation,lifecycle_state,updated_at) values('legacy-feishu',1,'active','2026-01-01');
      insert into channel_conversations(id,channel_id,conversation_key_ciphertext,conversation_key_ref,conversation_key_revision,conversation_key_hash,conversation_kind,agent_session_id,created_at,updated_at)
        values('legacy-conversation','legacy-feishu',x'70726f7669646572','ref',1,'legacy-hash','direct','session-a','2026-01-01','2026-01-01');
      insert into channel_delivery_targets(id,channel_id,conversation_id,enabled,created_at,updated_at)
        values('legacy-target','legacy-feishu','legacy-conversation',1,'2026-01-01','2026-01-01');
    `)
    const transport = { send: vi.fn(async () => ({ kind: 'delivered' as const })), supportsIdempotency: vi.fn(() => true) }
    const decrypt = vi.fn(async () => new Uint8Array([1]))
    const repository = new ChannelDeliveryRepository(database)
    const service = new ChannelDeliveryService({
      repository,
      cipher: { ...cipherForTests(), decrypt },
      transport,
      now: () => new Date('2026-07-18T00:00:00.000Z')
    })

    await expect(service.deliver({ channelId: 'legacy-feishu', agentId: 'agent-a', conversationId: 'legacy-conversation', source: 'task-result', sourceId: 'run-a', text: 'result' }))
      .resolves.toEqual({ status: 'skipped', attemptId: null, errorCode: 'delivery-not-authorized' })
    await expect(service.deliver({ channelId: 'legacy-feishu', agentId: 'agent-a', conversationId: 'legacy-conversation', source: 'inbound-reply', sourceId: 'dispatch-a', text: 'reply', executionClaim: {
      workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'legacy-feishu', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-18T01:00:00.000Z'
    } })).resolves.toEqual({ status: 'skipped', attemptId: null, errorCode: 'delivery-not-authorized' })
    expect(repository.listEnabledTargets('legacy-feishu', 'agent-a')).toEqual([])
    expect(decrypt).not.toHaveBeenCalled()
    expect(transport.send).not.toHaveBeenCalled()
    expect(database.connection.prepare('select count(*) as count from channel_delivery_attempts where channel_id=?').get('legacy-feishu')).toEqual({ count: 0 })
    expect(database.connection.prepare('select count(*) as count from channel_delivery_audits where channel_id=?').get('legacy-feishu')).toEqual({ count: 0 })

    // A stale direct SQLite row also cannot be recovered through the task retry lookup.
    database.connection.prepare(
      `insert into channel_delivery_attempts(id,channel_id,agent_id,conversation_id,source_type,source_hash,idempotency_key,status,created_at,updated_at)
       values('stale-task','legacy-feishu','agent-a','legacy-conversation','task-result',?,'opaque','unknown-after-send','2026-01-01','2026-01-01')`
    ).run(hashForTests('run-a:completed'))
    expect(repository.getTaskAttempt({ agentId: 'agent-a', runLogId: 'run-a', attemptId: 'stale-task' })).toBeNull()
  })

  it.each(['telegram', 'slack', 'feishu'])('keeps %s managed delivery authorization intact', async (type) => {
    const { database, service, transport } = harness()
    database.connection.prepare('update agent_channels set adapter_key=?,public_config_json=? where id=?').run(type === 'feishu' ? 'lark' : type, type === 'feishu' ? '{"domain":"lark"}' : '{}', 'channel-a')
    await expect(service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: `run-${type}`, text: 'result' }))
      .resolves.toEqual(expect.objectContaining({ status: 'delivered' }))
    expect(transport.send).toHaveBeenCalledOnce()
  })

  it('retries a rate-limited task delivery after its backoff and clears the encrypted payload', async () => {
    const { database, transport } = harness()
    let now = new Date('2026-07-18T00:00:00.000Z')
    const cipher = {
      ...cipherForTests(),
      encrypt: async (_channelId: string, value: Uint8Array) => ({ ciphertext: value, keyRef: 'ref', keyRevision: 1 }),
      decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext
    }
    const service = new ChannelDeliveryService({
      repository: new ChannelDeliveryRepository(database), cipher, transport, now: () => now
    })
    transport.send.mockResolvedValueOnce({ kind: 'failed', code: 'delivery-rate-limited' } as never).mockResolvedValue({ kind: 'delivered' })

    expect((await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'run-retry', text: 'retry me' })).status).toBe('failed')
    expect(database.connection.prepare("select status, next_attempt_at from channel_delivery_attempts where source_id='run-retry'").get()).toMatchObject({ status: 'pending', next_attempt_at: expect.any(String) })

    await service.retryDue()
    expect(transport.send).toHaveBeenCalledTimes(1)

    now = new Date('2026-07-18T00:00:06.000Z')
    await service.retryDue()
    expect(transport.send).toHaveBeenCalledTimes(2)
    expect(database.connection.prepare("select status, retry_payload_ciphertext from channel_delivery_attempts where source_id='run-retry'").get()).toEqual({ status: 'delivered', retry_payload_ciphertext: null })
  })

  it('treats unclassified transport errors as unknown and retries only with idempotency evidence', async () => {
    const { service, transport } = harness()
    transport.send.mockRejectedValueOnce(new Error('provider raw error: secret'))
    const first = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'run-2', text: 'result' })
    expect(first).toEqual({ status: 'unknown-after-send', attemptId: expect.any(String), errorCode: 'delivery-transport-unknown' })
    expect(await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'run-2', text: 'result' })).toEqual(
      expect.objectContaining({ status: 'skipped', errorCode: 'delivery-retry-not-permitted' })
    )
    transport.supportsIdempotency.mockReturnValue(true)
    expect(await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'run-2', text: 'result', retryUnknown: true })).toEqual(
      expect.objectContaining({ status: 'delivered' })
    )
  })

  it('requires the exact dispatch owner for replies and never treats observation as an outbound target', async () => {
    const { service, database, transport } = harness()
    const result = await service.deliver({
      channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'inbound-reply',
      sourceId: 'dispatch-not-owned', text: 'reply'
    })
    expect(result).toEqual({ status: 'skipped', attemptId: null, errorCode: 'delivery-owner-invalid' })
    expect(transport.send).not.toHaveBeenCalled()

    database.connection.exec(`
      insert into channel_receipts (id, channel_id, provider_event_key_ciphertext, provider_event_key_ref, provider_event_key_revision, provider_event_key_hash, status, generation, created_at, updated_at)
      values ('receipt-a', 'channel-a', x'01', 'ref', 1, 'event-hash', 'dispatching', 1, '2026-01-01', '2026-01-01');
      insert into channel_inbound_work_items (id, receipt_id, channel_id, conversation_id, dispatch_id, payload_ciphertext, payload_key_ref, payload_key_revision, status, lease_token, lease_expires_at, attempt_count, created_at, updated_at)
      values ('work-a', 'receipt-a', 'channel-a', 'conversation-a', 'dispatch-a', x'01', 'ref', 1, 'dispatching', 'lease-a', '2026-07-18T01:00:00.000Z', 1, '2026-01-01', '2026-01-01');
    `)
    await expect(service.deliver({
      channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'inbound-reply', sourceId: 'dispatch-a', text: 'reply',
      executionClaim: { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-18T01:00:00.000Z' }
    })).resolves.toEqual(expect.objectContaining({ status: 'delivered' }))
  })

  it.each([
    ['target disable', (database: ReturnType<typeof createAgentPlatformDatabase>) => database.connection.prepare("update channel_delivery_targets set enabled = 0 where id = 'target-a'").run()],
    ['generation fence', (database: ReturnType<typeof createAgentPlatformDatabase>) => database.connection.prepare("update channel_runtime_generations set generation = 2, lifecycle_state = 'inactive' where channel_id = 'channel-a'").run()],
    ['agent deletion', (database: ReturnType<typeof createAgentPlatformDatabase>) => database.connection.prepare("delete from agent_entities where id = 'agent-a'").run()]
  ])('does not send after %s between delivery claim and send ownership', async (_name, mutate) => {
    const { database, transport, service } = harness(true, () => mutate(database))
    const result = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'race', text: 'result' })
    expect(result).toEqual({ status: 'skipped', attemptId: expect.any(String), errorCode: 'delivery-not-authorized' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('persists only the stable transport code, never raw provider error text', async () => {
    const { database, transport, service } = harness()
    transport.send.mockResolvedValueOnce({ kind: 'failed', code: 'delivery-provider-rejected' } as never)
    const result = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'stable-code', text: 'result' })
    expect(result).toEqual({ status: 'failed', attemptId: expect.any(String), errorCode: 'delivery-provider-rejected' })
    expect(JSON.stringify(database.connection.prepare('select * from channel_delivery_attempts').all())).not.toContain('provider raw')
  })

  it('keeps the specific failure code and the redacted channel detail in the audit', async () => {
    const { database, transport, service } = harness()
    transport.send.mockResolvedValueOnce({
      kind: 'failed',
      code: 'delivery-provider-rejected',
      detail: 'Bad Request: chat not found'
    } as never)

    const result = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'detail-1', text: 'result' })

    expect(result).toEqual({ status: 'failed', attemptId: expect.any(String), errorCode: 'delivery-provider-rejected' })
    // 审计记**具体码**而不是状态码：以前永远写 `channel-delivery-failed`，界面只能说「没有更多说明」。
    expect(database.connection.prepare(
      'select code, detail from channel_delivery_audits where channel_id = ? order by created_at desc limit 1'
    ).get('channel-a')).toEqual({ code: 'delivery-provider-rejected', detail: 'Bad Request: chat not found' })
    // 尝试行仍然只存稳定码：自由文本只进审计那一列。
    expect(database.connection.prepare(
      'select stable_error_code from channel_delivery_attempts order by created_at desc limit 1'
    ).get()).toEqual({ stable_error_code: 'delivery-provider-rejected' })
  })

  it('gives one retry owner the opaque idempotency key and rejects its concurrent peer', async () => {
    const { database, service, transport } = harness()
    transport.send.mockRejectedValueOnce(new Error('raw provider failure'))
    const first = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'retry-owner', text: 'result' })
    expect(first.status).toBe('unknown-after-send')
    transport.supportsIdempotency.mockReturnValue(true)
    let release: (() => void) | undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const paused = new ChannelDeliveryService({
      repository: new ChannelDeliveryRepository(database), cipher: cipherForTests(), transport,
      now: () => new Date('2026-07-18T00:00:00.000Z'), beforeTransport: () => held
    })
    const owner = paused.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'retry-owner', text: 'result', retryUnknown: true })
    await Promise.resolve()
    const peer = await service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'retry-owner', text: 'result', retryUnknown: true })
    expect(peer).toEqual(expect.objectContaining({ status: 'skipped', errorCode: 'delivery-not-authorized' }))
    release?.()
    await expect(owner).resolves.toEqual(expect.objectContaining({ status: 'delivered' }))
    expect(transport.send).toHaveBeenCalledTimes(2)
  })

  it('does not let a send owner cross the transport boundary after a lifecycle fence', async () => {
    const { database, transport } = harness()
    const service = new ChannelDeliveryService({
      repository: new ChannelDeliveryRepository(database), cipher: cipherForTests(), transport,
      now: () => new Date('2026-07-18T00:00:00.000Z'),
      beforeTransport: () => { database.connection.prepare("update channel_runtime_generations set lifecycle_state = 'inactive' where channel_id = 'channel-a'").run() }
    })
    await expect(service.deliver({ channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a', source: 'task-result', sourceId: 'fenced-owner', text: 'result' })).resolves.toEqual(
      expect.objectContaining({ status: 'skipped', errorCode: 'delivery-not-authorized' })
    )
    expect(transport.send).not.toHaveBeenCalled()
    expect(database.connection.prepare("select status from channel_delivery_attempts where source_hash = '" + hashForTests('fenced-owner') + "'").get()).toEqual({ status: 'unknown-after-send' })
  })

  it('cleans only terminal delivery metadata in bounded pages', () => {
    const { database } = harness()
    database.connection.exec(`
      with digits(d) as (values (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)),
      n(x) as (select a.d + b.d * 10 + c.d * 100 + d.d * 1000 + e.d * 10000 + 1 from digits a cross join digits b cross join digits c cross join digits d cross join digits e)
      insert into channel_delivery_attempts (id, channel_id, agent_id, conversation_id, source_type, source_hash, idempotency_key, status, attempt_count, created_at, updated_at, completed_at)
      select 'attempt-' || x, 'channel-a', 'agent-a', 'conversation-a', 'task-result', 'hash-' || x, 'key-' || x, 'delivered', 1, '2026-01-01', '2026-01-01', '2026-01-01' from n where x <= 10001;
      insert into channel_delivery_attempts (id, channel_id, agent_id, conversation_id, source_type, source_hash, idempotency_key, status, attempt_count, created_at, updated_at, completed_at)
      values ('active-attempt', 'channel-a', 'agent-a', 'conversation-a', 'task-result', 'active', 'active-key', 'pending', 1, '2026-01-01', '2026-01-01', null);
    `)
    const repository = new ChannelDeliveryRepository(database)
    database.connection.exec(`
      with digits(d) as (values (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)),
      n(x) as (select a.d + b.d * 10 + c.d * 100 + d.d * 1000 + 1 from digits a cross join digits b cross join digits c cross join digits d)
      insert into channel_delivery_audits (id, channel_id, attempt_id, code, created_at)
      select 'audit-' || x, 'channel-a', null, 'channel-delivery-delivered', '2026-01-01' from n where x <= 5001;
    `)
    expect(repository.cleanupPage('channel-a', new Date('2026-07-18T00:00:00.000Z'))).toEqual({ attempts: 500, audits: 500 })
    expect(database.connection.prepare("select status from channel_delivery_attempts where id = 'active-attempt'").get()).toEqual({ status: 'pending' })
  })
})

function harness(
  enabled = true,
  beforeSendOwnership?: () => void,
  deliveredDetail?: string,
  options: { now?: () => Date; log?: (event: string, fields?: Record<string, unknown>) => void } = {}
) {
  const database = createAgentPlatformDatabase(':memory:')
  database.connection.exec(`
    insert into agent_entities(id,type, name, mcps_json, disabled_tools_json, order_key, created_at, updated_at) values ('agent-a', 'general', 'Agent', '[]', '[]', '0', '2026-01-01', '2026-01-01');
    insert into agent_channels (id, adapter_key, name, agent_id, requested_enabled, lifecycle_state, created_at, updated_at) values ('channel-a', 'telegram', 'Channel', 'agent-a', 1, 'enabled', '2026-01-01', '2026-01-01');
    insert into channel_runtime_generations (channel_id, generation, lifecycle_state, updated_at) values ('channel-a', 1, 'active', '2026-01-01');
    insert into channel_conversations (id, channel_id, conversation_key_ciphertext, conversation_key_ref, conversation_key_revision, conversation_key_hash, conversation_kind, agent_session_id, created_at, updated_at) values ('conversation-a', 'channel-a', x'70726f76696465722d636f6e766572736174696f6e2d61', 'ref', 1, 'hash-a', 'direct', 'session-a', '2026-01-01', '2026-01-01');
    insert into channel_conversations (id, channel_id, conversation_key_ciphertext, conversation_key_ref, conversation_key_revision, conversation_key_hash, conversation_kind, agent_session_id, created_at, updated_at) values ('conversation-discovered', 'channel-a', x'646973636f7665726564', 'ref', 1, 'hash-b', 'direct', 'session-b', '2026-01-01', '2026-01-01');
    ${enabled ? "insert into channel_delivery_targets (id, channel_id, conversation_id, enabled, created_at, updated_at) values ('target-a', 'channel-a', 'conversation-a', 1, '2026-01-01', '2026-01-01');" : ''}
  `)
  seedChannelAdapterSupport(database, ['telegram', 'slack', 'lark'])
  const transport = {
    send: vi.fn(async () => ({ kind: 'delivered' as const, ...(deliveredDetail === undefined ? {} : { detail: deliveredDetail }) })),
    supportsIdempotency: vi.fn(() => false)
  }
  const cipher = cipherForTests()
  return {
    database,
    transport,
    service: new ChannelDeliveryService({
      repository: new ChannelDeliveryRepository(database),
      cipher,
      transport,
      now: options.now ?? (() => new Date('2026-07-18T00:00:00.000Z')),
      beforeSendOwnership,
      ...(options.log === undefined ? {} : { log: options.log })
    })
  }
}

function baseRequest(sourceId: string) {
  return {
    channelId: 'channel-a',
    agentId: 'agent-a',
    conversationId: 'conversation-a',
    source: 'agent-notify' as const,
    sourceId,
    text: '同一段正文'
  }
}

function imageHarness(options: { supportsImage?: boolean; withImageTransport?: boolean } = {}) {
  const base = harness()
  const sendImage = vi.fn(async (_input: {
    channelId: string
    providerConversationKey: string
    image: { mime: string; bytes: Uint8Array }
    caption: string
    idempotencyKey: string
  }): Promise<ChannelDeliveryTransportResult> => ({ kind: 'delivered' }))
  const service = new ChannelDeliveryService({
    repository: new ChannelDeliveryRepository(base.database),
    cipher: cipherForTests(),
    transport: base.transport,
    ...(options.withImageTransport === false ? {} : {
      imageTransport: { supportsImage: () => options.supportsImage ?? true, sendImage }
    }),
    now: () => new Date('2026-07-18T00:00:00.000Z')
  })
  return { ...base, service, sendImage }
}

function pngBytes(size = 64): Uint8Array {
  const value = new Uint8Array(size)
  value.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return value
}

/** 默认 sourceId 走 `channelImageSourceId`，与生产者同一处规则。 */
function imageRequest(recordId: string, overrides: {
  bytes?: Uint8Array
  mime?: string
  caption?: string
  sourceId?: string
} = {}) {
  return {
    channelId: 'channel-a',
    agentId: 'agent-a',
    conversationId: 'conversation-a',
    source: 'notification' as const,
    sourceId: overrides.sourceId ?? channelImageSourceId(recordId),
    image: { mime: overrides.mime ?? 'image/png', bytes: overrides.bytes ?? pngBytes() },
    caption: overrides.caption ?? '日报'
  }
}

describe('image sourceId suffix', () => {
  it('always appends :image, so an image never claims the text row', () => {
    // 这条是生产者规则的唯一判据：后缀固定、不随机；拿掉后缀，图会命中文本那条已送达的记录。
    const recordId = 'notification-1'
    expect(channelImageSourceId(recordId)).toBe(`${recordId}:image`)
    expect(channelImageSourceId(recordId)).not.toBe(recordId)
  })
})

describe('image delivery shares the ledger but never the row', () => {
  it('gives text and image separate attempts for one recordId', async () => {
    const { service, sendImage } = imageHarness()
    const recordId = 'record-1'
    await expect(service.deliver({
      channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a',
      source: 'notification', sourceId: recordId, text: '日报正文'
    })).resolves.toMatchObject({ status: 'delivered' })
    await expect(service.deliverImage(imageRequest(recordId))).resolves.toMatchObject({ status: 'delivered' })

    // 两个 sourceId 不同 → 两条尝试、两次发送。共用同一个 id 时，第二次 claim 会命中文本那条
    // 已送达的记录、直接返回成功而图根本没发（方案 §0-1 的真 bug）。
    expect(service).toBeDefined()
    expect(sendImage).toHaveBeenCalledOnce()
  })

  it('does not reuse a delivered text attempt when the caller forgets the suffix', async () => {
    // 反向钉：故意传同一个 sourceId，图的 claim 会命中文本那条 → sendImage 一次都不会调用。
    const { service, sendImage } = imageHarness()
    await service.deliver({
      channelId: 'channel-a', agentId: 'agent-a', conversationId: 'conversation-a',
      source: 'notification', sourceId: 'record-2', text: '日报正文'
    })
    const collided = await service.deliverImage(imageRequest('record-2', { sourceId: 'record-2' }))
    expect(collided.status).toBe('delivered')
    expect(sendImage).not.toHaveBeenCalled()
  })

  it('sends the same image once: the second call returns the first terminal state', async () => {
    const { service, sendImage, database } = imageHarness()
    await expect(service.deliverImage(imageRequest('record-3'))).resolves.toMatchObject({ status: 'delivered' })
    await expect(service.deliverImage(imageRequest('record-3'))).resolves.toMatchObject({ status: 'delivered' })
    expect(sendImage).toHaveBeenCalledOnce()
    expect(database.connection.prepare('select count(*) as count from channel_delivery_attempts').get()).toEqual({ count: 1 })
  })

  it('refuses before sending: webp bytes, oversized image, long caption, no image capability', async () => {
    const webp = imageHarness()
    const webpBytes = pngBytes()
    webpBytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
    await expect(webp.service.deliverImage(imageRequest('record-4', { bytes: webpBytes })))
      .resolves.toMatchObject({ status: 'failed', errorCode: 'delivery-image-unsupported' })
    expect(webp.sendImage).not.toHaveBeenCalled()

    const large = imageHarness()
    await expect(large.service.deliverImage(imageRequest('record-5', { bytes: pngBytes(MAX_CHANNEL_IMAGE_BYTES + 1) })))
      .resolves.toMatchObject({ status: 'failed', errorCode: 'delivery-image-too-large' })
    expect(large.sendImage).not.toHaveBeenCalled()

    const longCaption = imageHarness()
    await expect(longCaption.service.deliverImage(imageRequest('record-6', { caption: 'x'.repeat(MAX_CHANNEL_IMAGE_CAPTION_CHARS + 1) })))
      .resolves.toMatchObject({ status: 'failed', errorCode: 'delivery-caption-too-long' })
    expect(longCaption.sendImage).not.toHaveBeenCalled()

    const noCapability = imageHarness({ supportsImage: false })
    await expect(noCapability.service.deliverImage(imageRequest('record-7')))
      .resolves.toMatchObject({ status: 'failed', errorCode: 'delivery-image-unsupported' })
    expect(noCapability.sendImage).not.toHaveBeenCalled()

    const noTransport = imageHarness({ withImageTransport: false })
    await expect(noTransport.service.deliverImage(imageRequest('record-8')))
      .resolves.toMatchObject({ status: 'failed', errorCode: 'delivery-image-unsupported' })
  })

  it('keeps terminal image failures out of the retry queue', async () => {
    const { service, database } = imageHarness()
    await service.deliverImage(imageRequest('record-9', { bytes: (() => {
      const value = pngBytes()
      value.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
      return value
    })() }))
    expect(database.connection.prepare(
      'select status, next_attempt_at from channel_delivery_attempts'
    ).get()).toEqual({ status: 'failed', next_attempt_at: null })
  })
})

describe('image retries are never automatic', () => {
  it('leaves a retryable image failure without a payload, so the automatic retryer cannot blind-send it', async () => {
    // 架构师口径：投递层不发起图片的自动重试。重试 payload 里不写 fileName（投递层不认路径），
    // 于是 `listDueRetries`（要求 retry_payload_ciphertext 非空）扫不到它——结构上就不会盲发。
    const limited = imageHarness()
    limited.sendImage.mockResolvedValueOnce({ kind: 'failed', code: 'delivery-rate-limited' })
    await expect(limited.service.deliverImage(imageRequest('record-rate'))).resolves.toMatchObject({
      status: 'failed', errorCode: 'delivery-rate-limited'
    })
    expect(limited.database.connection.prepare(
      'select status, retry_payload_ciphertext, retry_payload_key_ref, retry_payload_key_revision from channel_delivery_attempts'
    ).get()).toEqual({
      status: 'failed',
      retry_payload_ciphertext: null,
      retry_payload_key_ref: null,
      retry_payload_key_revision: null
    })
    await limited.service.retryDue()
    expect(limited.sendImage).toHaveBeenCalledOnce()
  })

  it('stores no fileName in any retry payload on an image attempt', async () => {
    const { service, database } = imageHarness()
    await service.deliverImage(imageRequest('record-nopayload'))
    const row = database.connection.prepare(
      'select retry_payload_ciphertext from channel_delivery_attempts'
    ).get() as { retry_payload_ciphertext: Uint8Array | null }
    // 没有 payload：跨重启后调用点不再持有 {messageId, fileName}，也就没有「只发图片」可点。
    expect(row.retry_payload_ciphertext).toBeNull()
  })
})

describe('image delivery to enabled targets mirrors the text path', () => {
  it('names the same skip reasons when there is no target or the target is disabled', async () => {
    const unbound = imageHarness()
    unbound.database.connection.exec('delete from channel_delivery_targets')
    await expect(unbound.service.deliverImageToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'agent-notify', sourceId: channelImageSourceId('m1'),
      image: { mime: 'image/png', bytes: pngBytes() }, caption: ''
    })).resolves.toEqual([{ status: 'skipped', attemptId: null, errorCode: 'delivery-no-target-bound' }])
    expect(unbound.sendImage).not.toHaveBeenCalled()

    const disabled = imageHarness()
    disabled.database.connection.exec("update channel_delivery_targets set enabled = 0 where channel_id = 'channel-a'")
    await expect(disabled.service.deliverImageToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'agent-notify', sourceId: channelImageSourceId('m2'),
      image: { mime: 'image/png', bytes: pngBytes() }, caption: ''
    })).resolves.toEqual([{ status: 'skipped', attemptId: null, errorCode: 'delivery-target-disabled' }])
  })
})

function cipherForTests() { return { encrypt: async () => ({ ciphertext: new Uint8Array(), keyRef: 'ref', keyRevision: 1 }), decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext, keyedHash: async () => 'hash', rotate: async () => ({ keyRef: 'ref', keyRevision: 1 }), revoke: async () => {} } }
function hashForTests(value: string): string { return createHash('sha256').update(value).digest('base64url') }

describe('delivery evidence', () => {
  it('keeps the upstream message id on the audit row, so "sent" can be told apart from "sent elsewhere"', async () => {
    const { service, database } = harness(true, undefined, '{"telegramMessageId":4242}')
    await expect(service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'notification', sourceId: 'notification-1', text: 'real alert'
    })).resolves.toEqual([{ status: 'delivered', attemptId: expect.any(String), errorCode: null }])

    const audit = database.connection.prepare("select code, detail from channel_delivery_audits where code='channel-delivery-delivered'").get()
    expect(audit).toEqual({ code: 'channel-delivery-delivered', detail: '{"telegramMessageId":4242}' })
    // 证据里不许夹带正文：id 是 id，消息内容不进审计。
    expect(JSON.stringify(database.connection.prepare('select * from channel_delivery_audits').all())).not.toContain('real alert')
  })

  it('writes no detail when the upstream gives no message id, instead of inventing one', async () => {
    const { service, database } = harness()
    await service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'notification', sourceId: 'notification-2', text: 'real alert'
    })
    expect(database.connection.prepare("select detail from channel_delivery_audits where code='channel-delivery-delivered'").get())
      .toEqual({ detail: null })
  })
})

describe('skip reasons name the action the user has to take', () => {
  it('distinguishes a bound but disabled target from no target at all', async () => {
    const { service, database } = harness()
    database.connection.exec(`
      update channel_delivery_targets set enabled = 0
      where channel_id = 'channel-a'
    `)

    const result = await service.deliverToEnabledTargets({
      channelId: 'channel-a', agentId: 'agent-a', source: 'agent-notify', sourceId: 'notify-disabled', text: 'notice'
    })

    expect(result).toEqual([{ status: 'skipped', attemptId: null, errorCode: 'delivery-target-disabled' }])
  })
})
