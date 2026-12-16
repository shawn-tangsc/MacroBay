import type { AgentPlatformDatabase } from '../ai/agent-platform/db/createAgentPlatformDatabase'
import { credentialFieldsFor } from './channelCredentialPreview'
import { managedChannelSql } from './ChannelManagementPredicates'
import type { AgentPermissionMode } from '../ai/agent-platform/schemas/agentSchemas'
import type {
  ChannelConversationSafeView,
  ChannelWorkspaceOverride,
  ChannelDeliveryAttemptSafeView,
  ChannelDeliveryAuditSafeView,
  ChannelManagementAuditView,
  ChannelManagementSafeView,
  ChannelManagementState,
  ChannelPolicySafeView,
  ChannelRuntimeAuditCursor,
  ChannelRuntimeAuditPage,
  ChannelRuntimeSafeView
} from './ChannelManagementContracts'

type ChannelRow = {
  id: string
  type: 'telegram' | 'slack' | 'feishu' | 'qq' | 'discord' | 'wechat'
  name: string
  agent_id: string
  credential_revision: number | null
  credential_health: 'configured' | 'missing' | 'unavailable'
  requested_enabled: number
  migration_state: string
  workspace_json: string | null
  active_chat_ids_json: string | null
  permission_mode: string | null
  created_at: string
  updated_at: string
  auto_disabled_at: string | null
  last_enabled_at: string | null
}

const MANAGED_CHANNEL_SQL = managedChannelSql()

/** Safe projections only: provider keys, cipher material, refs and session IDs never leave this repository. */
export class ChannelManagementQueryRepository {
  constructor(private readonly database: AgentPlatformDatabase) {}

  get(id: string): ChannelManagementSafeView | null {
    const row = this.database.connection.prepare(
      `select id, case when adapter_key = 'lark' then 'feishu' else adapter_key end as type, name, agent_id, credential_revision, credential_health, requested_enabled, lifecycle_state as migration_state, workspace_json, active_chat_ids_json, permission_mode, created_at, updated_at,
       (select max(a.created_at) from channel_management_audits a where a.channel_id = agent_channels.id and a.action = 'disable' and a.summary_json like '%\"reason\":\"single-channel-invariant\"%') as auto_disabled_at,
       (select max(a.created_at) from channel_management_audits a where a.channel_id = agent_channels.id and a.action in ('request-enable','restart') and a.code is null) as last_enabled_at
       from agent_channels where id = ? and ${MANAGED_CHANNEL_SQL} 
         and not exists (select 1 from channel_management_tombstones where channel_id = agent_channels.id)`
    ).get(id) as ChannelRow | undefined
    return row ? toSafeView(row) : null
  }

  list(): ChannelManagementSafeView[] {
    return (this.database.connection.prepare(
      `select id, case when adapter_key = 'lark' then 'feishu' else adapter_key end as type, name, agent_id, credential_revision, credential_health, requested_enabled, lifecycle_state as migration_state, workspace_json, active_chat_ids_json, permission_mode, created_at, updated_at,
       (select max(a.created_at) from channel_management_audits a where a.channel_id = agent_channels.id and a.action = 'disable' and a.summary_json like '%\"reason\":\"single-channel-invariant\"%') as auto_disabled_at,
       (select max(a.created_at) from channel_management_audits a where a.channel_id = agent_channels.id and a.action in ('request-enable','restart') and a.code is null) as last_enabled_at
       from agent_channels where ${MANAGED_CHANNEL_SQL} 
         and not exists (select 1 from channel_management_tombstones where channel_id = agent_channels.id)
       order by updated_at desc, id asc`
    ).all() as ChannelRow[]).map(toSafeView)
  }

  audits(channelId: string, limit: number, offset: number): ChannelManagementAuditView[] {
    return (this.database.connection.prepare(
      `select id, channel_id, actor_id, action, code, created_at from channel_management_audits
       where channel_id = ? order by created_at desc, id desc limit ? offset ?`
    ).all(channelId, limit, offset) as Array<{ id: string; channel_id: string; actor_id: string; action: string; code: string | null; created_at: string }>).map((row) => ({
      id: row.id, channelId: row.channel_id, actorId: row.actor_id, action: row.action, code: row.code, createdAt: row.created_at
    }))
  }

  runtime(channelId: string): ChannelRuntimeSafeView {
    const row = this.database.connection.prepare(
      `select generation, lifecycle_state, updated_at from channel_runtime_generations where channel_id = ?`
    ).get(channelId) as { generation: number; lifecycle_state: 'active' | 'inactive' | 'deleted'; updated_at: string } | undefined
    return row
      ? { channelId, generation: row.generation, lifecycle: row.lifecycle_state, updatedAt: row.updated_at }
      : { channelId, generation: 0, lifecycle: 'missing', updatedAt: null }
  }

  /**
   * One row per channel/conversation binding. Channels without conversations still produce one row
   * with a null session so the settings surface can render them.
   */
  runtimeRows(): Array<{
    channelId: string
    type: ChannelRow['type']
    agentId: string
    requestedEnabled: boolean
    migrationState: string
    generation: number
    lifecycleState: 'active' | 'inactive' | 'deleted' | null
    sessionId: string | null
  }> {
    const rows = this.database.connection.prepare(
      `select c.id, case when c.adapter_key = 'lark' then 'feishu' else c.adapter_key end as type, c.agent_id, c.requested_enabled, c.lifecycle_state as migration_state,
              g.generation, g.lifecycle_state, v.agent_session_id
       from agent_channels c
       left join channel_runtime_generations g on g.channel_id = c.id
       left join channel_conversations v on v.channel_id = c.id
       where ${MANAGED_CHANNEL_SQL}
         and not exists (select 1 from channel_management_tombstones t where t.channel_id = c.id)
       order by c.updated_at desc, c.id asc, v.created_at asc`
    ).all() as Array<{
      id: string
      type: ChannelRow['type']
      agent_id: string
      requested_enabled: number
      migration_state: string
      generation: number | null
      lifecycle_state: 'active' | 'inactive' | 'deleted' | null
      agent_session_id: string | null
    }>
    return rows.map((row) => ({
      channelId: row.id,
      type: row.type,
      agentId: row.agent_id,
      requestedEnabled: row.requested_enabled === 1,
      migrationState: row.migration_state,
      generation: row.generation ?? 0,
      lifecycleState: row.lifecycle_state,
      sessionId: row.agent_session_id
    }))
  }

  deliveryAttempts(channelId: string, limit: number, offset: number): ChannelDeliveryAttemptSafeView[] {
    return (this.database.connection.prepare(
      `select id, source_type, status, stable_error_code, created_at, updated_at, completed_at
       from channel_delivery_attempts where channel_id = ? and exists (
         select 1 from agent_channels where id = channel_delivery_attempts.channel_id
           and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
       ) order by created_at desc, id desc limit ? offset ?`
    ).all(channelId, limit, offset) as Array<{
      id: string; source_type: ChannelDeliveryAttemptSafeView['source']; status: ChannelDeliveryAttemptSafeView['status']; stable_error_code: string | null
      created_at: string; updated_at: string; completed_at: string | null
    }>).map((row) => ({
      id: row.id, source: row.source_type, status: row.status, code: row.stable_error_code,
      createdAt: row.created_at, updatedAt: row.updated_at, completedAt: row.completed_at
    }))
  }

  /**
   * 运行审计的一页（设置页日志面板的「运行异常」那一类）。
   *
   * 分页用 keyset 而不是 offset：`created_at` 相同的行很多（一次失败会连写几条），
   * offset 在插入并发下会漏行或重复。索引就是 `(channel_id, created_at desc, id asc)`，
   * 所以排序必须与之相同，游标也按 `(createdAt, id asc)` 往后走。
   */
  runtimeAudits(channelId: string, limit: number, cursor: ChannelRuntimeAuditCursor | null): ChannelRuntimeAuditPage {
    const rows = (cursor === null
      ? this.database.connection.prepare(
        `select id, code, created_at from channel_runtime_audits
         where channel_id = ? and exists (
           select 1 from agent_channels where id = channel_runtime_audits.channel_id
             and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
         ) order by created_at desc, id asc limit ?`
      ).all(channelId, limit)
      : this.database.connection.prepare(
        `select id, code, created_at from channel_runtime_audits
         where channel_id = ? and (created_at < ? or (created_at = ? and id > ?)) and exists (
           select 1 from agent_channels where id = channel_runtime_audits.channel_id
             and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
         ) order by created_at desc, id asc limit ?`
      ).all(channelId, cursor.createdAt, cursor.createdAt, cursor.id, limit)) as Array<{
      id: string; code: string; created_at: string
    }>
    const last = rows.at(-1)
    return {
      rows: rows.map((row) => ({ id: row.id, code: row.code, createdAt: row.created_at })),
      nextCursor: last === undefined || rows.length < limit ? null : { createdAt: last.created_at, id: last.id }
    }
  }

  /**
   * 日志面板读的投递审计：**只返回失败**。
   *
   * 这一栏的标题就是「最近一次发送失败」，而面板以前把每一条都当失败渲染——用户 2026-11-04
   * 看到四条「发送失败：没有更多说明」，实际全是**发送成功**。成功码在读取处就排除，
   * 面板侧再兜一层（不认识的成功码也不许画成失败）。
   */
  deliveryAudits(channelId: string, limit: number, offset: number): ChannelDeliveryAuditSafeView[] {
    return (this.database.connection.prepare(
      `select id, attempt_id, code, detail, created_at from channel_delivery_audits
       where channel_id = ? and code <> 'channel-delivery-delivered' and exists (
         select 1 from agent_channels where id = channel_delivery_audits.channel_id
           and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
       ) order by created_at desc, id desc limit ? offset ?`
    ).all(channelId, limit, offset) as Array<{ id: string; attempt_id: string | null; code: string; detail: string | null; created_at: string }>).map((row) => ({
      id: row.id, attemptId: row.attempt_id, code: row.code, detail: row.detail, createdAt: row.created_at
    }))
  }

  /**
   * 每个通道当前**启用且已绑定会话**的投递目标（只取通道 id 与会话类型，不取会话 id 或名称）。
   * 一次查询取全量：通道数量是个位数，逐通道查会把一个只读投影变成 N+1。
   *
   * 两个条件缺一不可，并且必须与投递判据同源（通道方案 §2.3）：只数 `enabled` 会让设置行把一条
   * 没绑会话的历史目标算成「已绑定 / 多目标」，而投递侧判为未绑定——同一个事实两处说法。
   */
  enabledDeliveryTargets(): Array<{ channelId: string; conversationKind: ChannelConversationSafeView['kind'] }> {
    return (this.database.connection.prepare(
      `select t.channel_id as channel_id, c.conversation_kind as conversation_kind
       from channel_delivery_targets t join channel_conversations c on c.id = t.conversation_id
       where t.enabled = 1 and c.agent_session_id is not null and exists (
         select 1 from agent_channels where id = t.channel_id and ${MANAGED_CHANNEL_SQL}
       )
       order by t.channel_id asc, t.updated_at asc, t.id asc`
    ).all() as Array<{ channel_id: string; conversation_kind: ChannelConversationSafeView['kind'] }>).map((row) => ({
      channelId: row.channel_id,
      conversationKind: row.conversation_kind
    }))
  }

  /** 这条频道有没有任何投递目标（含停用的）：决定「自动绑定」要不要动手。 */
  hasAnyDeliveryTarget(channelId: string): boolean {
    return Boolean(this.database.connection.prepare(
      'select 1 as present from channel_delivery_targets where channel_id = ? limit 1'
    ).get(channelId))
  }

  conversations(channelId: string, limit: number): ChannelConversationSafeView[] {
    return (this.database.connection.prepare(
      `select c.id, c.conversation_kind, c.agent_session_id, c.session_title, c.created_at,
              coalesce(t.enabled, 0) as target_enabled
       from channel_conversations c left join channel_delivery_targets t on t.conversation_id = c.id and t.channel_id = c.channel_id
       where c.channel_id = ? and exists (
         select 1 from agent_channels where id = c.channel_id and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
       ) order by c.created_at desc, c.id desc limit ?`
    ).all(channelId, limit) as Array<{
      id: string; conversation_kind: ChannelConversationSafeView['kind']; agent_session_id: string | null
      session_title: string | null; target_enabled: number; created_at: string
    }>).map((row) => ({
      id: row.id,
      kind: row.conversation_kind,
      hasBoundSession: Boolean(row.agent_session_id),
      targetEnabled: Boolean(row.target_enabled),
      // `session_title` 以前只写在类型里、没进 select：会话列表读到的名字永远是 null（2026-11-05 修）。
      sessionTitle: row.session_title ?? null,
      createdAt: row.created_at
    }))
  }

  policies(channelId: string, limit: number): ChannelPolicySafeView[] {
    return (this.database.connection.prepare(
      `select id, subject_type, conversation_kind, created_at from channel_allow_policies
       where channel_id = ? and exists (
         select 1 from agent_channels where id = channel_allow_policies.channel_id
           and ${MANAGED_CHANNEL_SQL} and adapter_key <> 'wechat'
       ) order by created_at desc, id desc limit ?`
    ).all(channelId, limit) as Array<{
      id: string; subject_type: ChannelPolicySafeView['subjectType']; conversation_kind: ChannelPolicySafeView['conversationKind']; created_at: string
    }>).map((row) => ({ id: row.id, subjectType: row.subject_type, conversationKind: row.conversation_kind, createdAt: row.created_at }))
  }
}

function toSafeView(row: ChannelRow): ChannelManagementSafeView {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    agentId: row.agent_id,
    requestedEnabled: Boolean(row.requested_enabled),
    state: normalizeState(row.migration_state),
    credential: {
      status: row.type === 'wechat' || row.credential_revision === null ? 'missing' : row.credential_health,
      hasCredential: row.type !== 'wechat' && row.credential_revision !== null && row.credential_health === 'configured',
      revision: row.type === 'wechat' ? null : row.credential_revision,
      // 静态兜底：按描述符把所有字段都写成星号（这一层没有 Vault，不知道哪些字段真的缺）。
      // 真正按字段的掩码由 `channelCredentialProjection` 覆盖；这里**不按平台写 if**。
      maskedFields: row.type !== 'wechat' && row.credential_revision !== null && row.credential_health === 'configured'
        ? Object.fromEntries(credentialFieldsFor(row.type).map((field) => [field, '********']))
        : {}
    },
    workspace: readWorkspace(row.workspace_json),
    allowedChatIds: readAllowedChatIds(row.active_chat_ids_json),
    permissionMode: readPermissionMode(row.permission_mode),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    autoDisabled: { autoDisabledAt: row.auto_disabled_at ?? null, lastEnabledAt: row.last_enabled_at ?? null }
  }
}

/** 存的是原始 JSON；`null`（这一版新建的行）与坏 JSON 一样落回系统默认目录，不猜一个工作区 id。 */
function readWorkspace(value: string | null): ChannelWorkspaceOverride {
  if (value === null) return { type: 'system' }
  try {
    const parsed = JSON.parse(value) as { type?: unknown; workspaceId?: unknown }
    if (parsed?.type === 'user' && typeof parsed.workspaceId === 'string' && parsed.workspaceId.length > 0) {
      return { type: 'user', workspaceId: parsed.workspaceId }
    }
  } catch { /* 坏 JSON 也落回系统默认目录 */ }
  return { type: 'system' }
}

/** `null` 与 `[]` 同义：**空＝允许所有**。坏形状一律当空，方向是「允许」而不是静默拦死。 */
function readAllowedChatIds(value: string | null): readonly string[] {
  if (value === null) return []
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
  } catch {
    return []
  }
}

/** 只认四档；**`null` 就是继承**，不把助手级默认值 `'default'` 当前者的替代。 */
function readPermissionMode(value: string | null): AgentPermissionMode | null {
  return value === 'default' || value === 'acceptEdits' || value === 'bypassPermissions' || value === 'plan' ? value : null
}

function normalizeState(value: string): ChannelManagementState {
  if (value === 'enabled' || value === 'runtime-ready') return 'runtime-ready'
  if (value === 'ready' || value === 'configuration-ready') return 'configuration-ready'
  if (value === 'disabled' || value === 'deleting') return value
  return 'credential-missing'
}
