import { randomUUID } from 'node:crypto'

import type { AgentPlatformDatabase } from '../../ai/agent-platform/db/createAgentPlatformDatabase'
import { qqChannelSql, supportedChannelSql } from '../ChannelManagementPredicates'

const QQ_CHANNEL_C_SQL = qqChannelSql('c')
// 必须是**函数**：`supportedChannelSql` 里含「进程内取证放行」，而放行是用户点启用之后才建立的。
// 写成常量会在模块加载时就把放行集算死（那时是空的），于是内存判定通过、写库永远为假——
// QQ 每连上一次、握手成功、立刻被当成「序号过期」关掉，单聊消息永远推不下来。
const RUNTIME_CHANNEL_C_SQL = (): string => supportedChannelSql('c')

/** State transition only; authorization remains inside QqRuntimeRepository.commitIfCurrent. */
export function qqGatewayStateUpsertSql(): string {
  return `insert into channel_qq_gateway_state(channel_id,generation,last_sequence,session_ref,session_revision,updated_at) values(?,?,?,null,null,?)
    on conflict(channel_id) do update set generation=excluded.generation,
      last_sequence=case
        when excluded.generation <> channel_qq_gateway_state.generation then excluded.last_sequence
        when excluded.last_sequence > channel_qq_gateway_state.last_sequence then excluded.last_sequence
        else channel_qq_gateway_state.last_sequence
      end,
      session_ref=case when excluded.generation <> channel_qq_gateway_state.generation then null else channel_qq_gateway_state.session_ref end,
      session_revision=case when excluded.generation <> channel_qq_gateway_state.generation then null else channel_qq_gateway_state.session_revision end,
      updated_at=excluded.updated_at`
}

/** QQ runtime persistence contains bounded sequence metadata and stable codes only. */
export class QqRuntimeRepository {
  constructor(private readonly database: AgentPlatformDatabase) {}

  commitIfCurrent(channelId: string, generation: number, sequence: number, now = new Date()): boolean {
    if (!Number.isSafeInteger(sequence) || sequence < 0) return false
    return this.database.transact(() => {
      const current = this.database.connection.prepare(
        `select 1 from channel_runtime_generations g join agent_channels c on c.id=g.channel_id join agent_entities a on a.id=c.agent_id
         where g.channel_id=? and g.generation=? and g.lifecycle_state='active' and ${QQ_CHANNEL_C_SQL} and ${RUNTIME_CHANNEL_C_SQL()}
           and c.lifecycle_state='enabled' and c.requested_enabled=1`
      ).get(channelId, generation)
      if (!current) return false
      return this.database.connection.prepare(qqGatewayStateUpsertSql()).run(channelId, generation, sequence, now.toISOString()).changes === 1
    })
  }

  /**
   * 诊断专用：**不过授权闸门**写一行运行审计。
   *
   * `auditIfCurrent` 要求「现役代际 + enabled + requested_enabled=1」才写得进去——启动失败时这仨
   * 恰恰可能已经不成立，于是最需要证据的那一刻一条都留不下（QQ 这次就是这样：0 行）。
   * 只给启动诊断用，码里不含凭据、不含 URL。
   */
  auditDiagnostic(channelId: string, code: string, now = new Date()): void {
    this.database.connection.prepare(
      'insert into channel_qq_runtime_audits(id,channel_id,code,created_at) values(?,?,?,?)'
    ).run(randomUUID(), channelId, code, now.toISOString())
  }

  auditIfCurrent(channelId: string, generation: number, code: string, now = new Date()): boolean {
    return this.database.connection.prepare(
      `insert into channel_qq_runtime_audits(id,channel_id,code,created_at) select ?,?,?,?
       where exists (select 1 from channel_runtime_generations g join agent_channels c on c.id=g.channel_id join agent_entities a on a.id=c.agent_id
         where g.channel_id=? and g.generation=? and g.lifecycle_state='active' and ${QQ_CHANNEL_C_SQL} and ${RUNTIME_CHANNEL_C_SQL()}
           and c.lifecycle_state='enabled' and c.requested_enabled=1)`
    ).run(randomUUID(), channelId, code, now.toISOString(), channelId, generation).changes === 1
  }

  cleanupAudits(now = new Date(), limit = 500): number {
    return this.database.connection.prepare(
      `delete from channel_qq_runtime_audits where id in (
         select audit.id from channel_qq_runtime_audits audit
         where audit.created_at < ? or 5000 <= (
           select count(*) from channel_qq_runtime_audits newer
           where newer.channel_id=audit.channel_id and (newer.created_at > audit.created_at or (newer.created_at=audit.created_at and newer.id > audit.id))
         ) order by audit.created_at asc,audit.id asc limit ?
       )`
    ).run(new Date(now.getTime() - 30 * 86_400_000).toISOString(), Math.max(1, Math.min(limit, 500))).changes as number
  }
}
