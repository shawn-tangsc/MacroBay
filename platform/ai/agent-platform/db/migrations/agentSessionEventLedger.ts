import type { AgentPlatformMigration } from '../createAgentPlatformDatabase'

/**
 * 过程事件账本（`docs-private/iterations/r49-embedded-agent-runtime/04-tech-design.md` §3.1–§3.5）。
 *
 * 新增的是一张**只追加**的表，不复用 `agent_session_messages`：那张表一行一条消息，
 * `searchable_text` 驱动搜索、预览、复制与重发；把工具事件塞进去会同时破坏那四处。
 *
 * 三件事在**同一条迁移**里落，也就是同一个事务：建表、会话表加两列、写下账本版本。
 * 拆成两条就可能出现「表建好了、两列没加」的半成品库，而那种库恰恰最难看出来。
 *
 * 会话表两列：
 *   `runtime_id`       这条会话用哪套运行时
 *   `runtime_version`  当时钉的版本，**只用于解释旧记录，不参与业务判断**（§3.1 原文）
 *
 * **这两列在 0055 里被删掉了**：`replaceAllState` 每次全量保存都会把会话按固定列重插，
 * 重插列表不含它们，所以是「写了会被抹」的假列。这里保留原样不改——已应用过的迁移不许改，
 * 删列只能由 0055 这个新迁移补。
 * 两列都可空、不回填：老会话就是「还不知道用哪套运行时」，不是「没有运行时」。
 *
 * 账本版本记在 `agent_platform_state_entries` 的 `agent_session_event_ledger` 一行里，
 * **不占 `pragma user_version`**：那是整库的标准位，而账本版本只管这一张表；占用的代价不是
 * 今天这点改动，是将来谁想用它表示整库 schema 版本时两边打架、还看不出为什么。
 *
 * 读侧判据不变：接受 `0..当前`，**只拒绝比当前新的版本**——那个库里的形状这个 build 读不懂，
 * 宁可说「读不了」也不许按自己的列形状硬读（基础规范第 1 条）。
 */
export const AGENT_SESSION_EVENTS_SCHEMA_VERSION = 1

/** 账本版本在 `agent_platform_state_entries` 里的键。 */
export const AGENT_SESSION_EVENTS_VERSION_KEY = 'agent_session_event_ledger'

export const AGENT_SESSION_EVENTS_MIGRATION_ID = '0054_agent_session_event_ledger'

export const agentSessionEventLedgerMigrations: AgentPlatformMigration[] = [
  {
    id: AGENT_SESSION_EVENTS_MIGRATION_ID,
    up: (connection) => {
      // 主键就是去重键：序号由翻译层按到达顺序分配（上游没有全局序号、也没有事件 id）。
      // 不再额外建 `(session_id, runtime_epoch, seq)` 索引——主键本身就是那个索引，
      // 重复建一份只会多占空间，不会多一次查询收益。
      connection.exec(`
        create table if not exists agent_session_events (
          session_id    text     not null,
          runtime_epoch text     not null,
          seq           integer  not null,
          kind          text     not null,
          turn_id       text,
          payload_json  text     not null,
          created_at    text     not null,
          primary key (session_id, runtime_epoch, seq)
        );

        alter table agent_sessions add column runtime_id text;
        alter table agent_sessions add column runtime_version text;
      `)

      // 只升不降：这条迁移若在一个已被未来 build 记过更高版本的库上重跑（不该发生，
      // 但代价是悄悄降级），宁可保持原值，让读侧的「拒绝未来版本」继续生效。
      // `json_extract` 读不出合法版本时条件为 NULL（不成立）→ 同样保持原值。
      connection.exec(`
        insert into agent_platform_state_entries (key, value_json, updated_at)
        values (
          '${AGENT_SESSION_EVENTS_VERSION_KEY}',
          '{"version":${AGENT_SESSION_EVENTS_SCHEMA_VERSION}}',
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        )
        on conflict(key) do update set
          value_json = excluded.value_json,
          updated_at = excluded.updated_at
        where json_extract(agent_platform_state_entries.value_json, '$.version') < ${AGENT_SESSION_EVENTS_SCHEMA_VERSION};
      `)
    }
  }
]
