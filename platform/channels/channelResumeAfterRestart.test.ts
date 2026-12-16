import { describe, expect, it, vi } from 'vitest'

import { createAgentPlatformDatabase } from '../ai/agent-platform/db/createAgentPlatformDatabase'
import { ChannelAdapterAcceptanceRegistry } from './ChannelAdapterAcceptanceRegistry'
import { ChannelManagementRepository } from './ChannelManagementRepository'
import { ChannelManagementService } from './ChannelManagementService'
import { CHANNEL_RESUME_RETRY_DELAYS_MS } from './channelStartupResume'
import { ChannelSecureHandoff } from './ChannelSecureHandoff'
import { seedChannelAdapterSupport } from './channelTestSupport'
import { isChannelRuntimeFailureMirrorCode, mirrorRuntimeFailure } from './channelRuntimeFailureMirror'

/**
 * 重启恢复：靠「现场自检」启用的频道，重启后要自己回来（用户 2026-11-04 报的 bug）。
 *
 * 以前恢复链对 `runtime-ready` 的频道一律走 `restart()`，而 `restart()` **没有自检放行**——
 * 适配器在库里仍是 blocked，于是被「适配器不支持」直接拒；恢复链再按「确定性失败」把它停用，
 * `requested_enabled` 也清零，下一次连恢复候选都没有了。表现就是：**每次重启都要读者再点一次启用**。
 *
 * 修法：没声明支持的平台走「启用」那条路（它带自检放行）；自检没过属于瞬时失败，**保留开启意图**，
 * 下次启动再试，而不是把读者的意图清掉。
 */

function harness(options: { smokeOk: boolean | (() => boolean); lateNowMs?: () => number }) {
  const database = createAgentPlatformDatabase(':memory:')
  // 六行全 blocked：这个用户是靠自检启用的。
  seedChannelAdapterSupport(database, [])
  database.connection.exec(`
    insert into agent_entities(id,type,name,mcps_json,disabled_tools_json,order_key,created_at,updated_at)
      values('agent-a','custom','Agent','[]','[]','a','2026-11-04','2026-11-04');
    insert into agent_channels(id,adapter_key,name,agent_id,public_config_json,requested_enabled,lifecycle_state,credential_health,credential_ref,credential_revision,created_at,updated_at)
      values('channel-a','telegram','test','agent-a','{}',1,'enabled','configured','ref-a',2,'2026-11-04','2026-11-04');
    insert into channel_runtime_generations(channel_id,generation,lifecycle_state,updated_at)
      values('channel-a',7,'inactive','2026-11-04T09:00:00.000Z');
  `)
  const repository = new ChannelManagementRepository(database)
  const runtime = { start: vi.fn(async () => true), stop: vi.fn() }
  const service = new ChannelManagementService({
    repository,
    vault: { inspectSafe: async (ref: string) => ({ credentialRef: ref, revision: 2, maskedFields: {} }) } as never,
    cipher: {} as never,
    registry: new ChannelAdapterAcceptanceRegistry(),
    acceptance: { isSupported: () => false },
    handoff: new ChannelSecureHandoff(),
    runtime,
    smoke: async () => {
      const ok = typeof options.smokeOk === 'function' ? options.smokeOk() : options.smokeOk
      return ok ? { ok: true } : { ok: false, code: 'telegram-network-unavailable' }
    },
    resume: {
      // 退避在用例里必须是确定性的：不等真时钟，但要真的走重试那几条路。
      retry: { delaysMs: [0, 0], wait: async () => undefined },
      // 晚重试的真实刻度是分钟级；这里注入同一份确定性的时钟与刻度，走的是同一条代码路径。
      ...(options.lateNowMs === undefined ? {} : { late: { nowMs: options.lateNowMs, delaysMs: [60_000] } }),
      // 与组合根同一份约定：闭集内的码镜像进运行日志面板（读者看得见的那张表）。
      recordRuntimeFailure: (channelId: string, code: string) => {
        if (isChannelRuntimeFailureMirrorCode(code)) {
          mirrorRuntimeFailure(database, channelId, null, code, new Date('2026-11-04T14:00:00.000Z'))
        }
      }
    },
    now: () => new Date('2026-11-04T14:00:00.000Z')
  })
  return { database, runtime, service }
}

describe('resuming a channel that was enabled by the on-the-spot self-check', () => {
  it('brings it back without the reader clicking enable again', async () => {
    const { database, runtime, service } = harness({ smokeOk: true })

    await service.resumeRequested()

    expect(database.connection.prepare(
      'select lifecycle_state, requested_enabled from agent_channels where id = ?'
    ).get('channel-a')).toEqual({ lifecycle_state: 'enabled', requested_enabled: 1 })
    expect(runtime.start).toHaveBeenCalled()
    // 不许出现「恢复时把自己停用」的自伤审计。
    expect(database.connection.prepare(
      "select count(*) as count from channel_management_audits where action = 'disable'"
    ).get()).toEqual({ count: 0 })
  })

  it('keeps the intent when the self-check cannot pass at boot, instead of clearing it', async () => {
    const { database, service } = harness({ smokeOk: false })

    await service.resumeRequested()

    // 瞬时失败（网络没通）不该把读者的开启意图清掉：保留 requested_enabled，下次启动再试。
    expect(database.connection.prepare(
      'select requested_enabled from agent_channels where id = ?'
    ).get('channel-a')).toEqual({ requested_enabled: 1 })
    expect(database.connection.prepare(
      "select count(*) as count from channel_management_audits where action = 'disable'"
    ).get()).toEqual({ count: 0 })
    expect(database.connection.prepare(
      "select count(*) as count from channel_runtime_audits where code = 'channel-runtime-started'"
    ).get()).toEqual({ count: 0 })
  })

  it('retries when the boot-time self-check hits a network blip, then comes up without the reader clicking', async () => {
    // 2026-12-11 现场：重启那一刻代理还没就绪，自检报 telegram-network-unavailable；
    // 旧行为只保留意图就收手，读者看到「开关开着、运行时没起」。现在要自己再试。
    let tries = 0
    const { database, runtime, service } = harness({ smokeOk: () => { tries += 1; return tries >= 3 } })

    await service.resumeRequested()

    expect(tries).toBe(3)
    expect(runtime.start).toHaveBeenCalledTimes(1)
    // 起来了：状态与意图都在，且没有留下「恢复失败」的结论。
    expect(database.connection.prepare(
      'select lifecycle_state, requested_enabled from agent_channels where id = ?'
    ).get('channel-a')).toEqual({ lifecycle_state: 'enabled', requested_enabled: 1 })
    // 最终起来了：不该留下「恢复失败」的结论。
    expect(database.connection.prepare(
      "select count(*) as count from channel_management_audits where action = 'resume-failed'"
    ).get()).toEqual({ count: 0 })
  })

  it('leaves a durable reason when every retry still fails — not just an in-memory flag', async () => {
    const { database, service } = harness({ smokeOk: false })

    await service.resumeRequested()

    // 意图保住（下次还会试），但这次必须能查到「为什么没起来」。
    expect(database.connection.prepare(
      'select requested_enabled from agent_channels where id = ?'
    ).get('channel-a')).toEqual({ requested_enabled: 1 })
    const rows = database.connection.prepare(
      "select code, summary_json from channel_management_audits where action = 'resume-failed'"
    ).all() as Array<{ code: string; summary_json: string }>
    expect(rows).toHaveLength(1)
    expect(rows[0]!.code).toBe('telegram-network-unavailable')
    const summary = JSON.parse(rows[0]!.summary_json) as Record<string, string>
    expect(summary.attempts).toBe('3')
    expect(summary.disposition).toBe('retry-exhausted')
    // 没起来就是没起来，不许写成成功：运行时一次都没被启动。
    expect(database.connection.prepare(
      "select count(*) as count from channel_management_audits where action = 'request-enable' and code is null"
    ).get()).toEqual({ count: 0 })
  })

  it('生产默认的退避不是空表：启动期瞬时失败必须有「再试一次」的机会', () => {
    // 这条守的是**默认策略**：用例里可以注入 0 延迟，但生产不能不重试——
    // 2026-12-11 的事故就是「一次 network-unavailable 就此收手」。
    expect(CHANNEL_RESUME_RETRY_DELAYS_MS.length).toBeGreaterThan(0)
    const total = CHANNEL_RESUME_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0)
    // 恢复链在 app.ts 里是 await 的：拖太久会压住界面首帧，60 秒是硬上限。
    expect(total).toBeLessThanOrEqual(60_000)
    expect([...CHANNEL_RESUME_RETRY_DELAYS_MS]).toEqual([...CHANNEL_RESUME_RETRY_DELAYS_MS].sort((a, b) => a - b))
  })

  // 2026-12-15：启动 5 次全失败、退避用尽，代理 23 秒后才回来，之后整晚没人再试。
  // 这一段守的是「用尽 ≠ 结束」以及**读者看得见原因**，两件事缺一条都还是那个事故。
  it('退避用尽时把真实原因写进运行日志面板，而不只是管理审计', async () => {
    const { database, service } = harness({ smokeOk: false })

    await service.resumeRequested()

    const rows = database.connection.prepare(
      'select channel_id, generation, code from channel_runtime_audits order by rowid'
    ).all()
    expect(rows).toEqual([{
      channel_id: 'channel-a',
      // 启动期失败发生在代际建立之前：编一个数字不如留空。
      generation: null,
      code: 'telegram-network-unavailable'
    }])
  })

  it('退避用尽之后还会自己再试：网络回来就起来，不用读者重启也不用再点一次', async () => {
    let tries = 0
    const clock = { ms: Date.parse('2026-12-15T20:09:02.634Z') }
    const { database, runtime, service } = harness({
      smokeOk: () => { tries += 1; return tries >= 5 },
      lateNowMs: () => clock.ms
    })

    // 启动那 46 秒的快速退避：三次全落空，运行时一次都没起来。
    await service.resumeRequested()
    expect(tries).toBe(3)
    expect(runtime.start).not.toHaveBeenCalled()
    expect(service.pendingResumeCount()).toBe(0)

    // 第一个 tick 只排期：启动恢复刚刚试过，不在同一秒再打一遍。
    await service.resumePending()
    expect(tries).toBe(3)
    expect(service.pendingResumeCount()).toBe(1)

    // 一分钟后：代理还没好，再失败一次，但待办还在。
    clock.ms += 60_000
    await service.resumePending()
    expect(tries).toBe(4)
    expect(service.pendingResumeCount()).toBe(1)

    // 再一分钟：网络通了，这条通道自己起来，待办清空。
    clock.ms += 60_000
    await service.resumePending()
    expect(tries).toBe(5)
    expect(runtime.start).toHaveBeenCalledTimes(1)
    expect(service.pendingResumeCount()).toBe(0)
    expect(database.connection.prepare(
      'select lifecycle_state, requested_enabled from agent_channels where id = ?'
    ).get('channel-a')).toEqual({ lifecycle_state: 'enabled', requested_enabled: 1 })
  })
})
