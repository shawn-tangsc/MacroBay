import type { AgentPlatformMigration } from '../createAgentPlatformDatabase'

/**
 * **AI 用量账 `ai_token_usage`**（殿稿 §14.2；Chief 2026-12-10 点头）。
 *
 * 为什么在平台库而不是分析库：它是所有 AI 调用的账，寿命比结论长（结论 14 天、分析 io 30 天/100MB），
 * 而且 DSH 与产品两条路径写同一张表——「一处真相」。产品侧只调平台写口，不自己开这个库。
 *
 * 三条不变量写进表约束，不靠调用方自觉：
 *
 * 1. **三态分开**：`ok` 有值 / `absent` 拿不到（必须带原因、四个 token 列全为 NULL）/ `failed` 取数失败（带错误码）。
 *    `absent` 与 `failed` 都不许记 0——0 是「真的用了 0」，和「拿不到」是两件事。
 * 2. **不拆未知**：供应商只报 total 时，prompt/completion 留 NULL，不做比例拆分（那会造出第二真相）。
 * 3. **计数列不同**：`events` / `tool_calls` 的 `0` 是事实（这一回合确实没调工具），只有不知道才 NULL。
 *
 * 老库：这张表是纯新增；没有它的库打开后自动建出来，已有数据一个字节不动（回归在
 * `createAgentPlatformDatabase.test.ts` 的 0056 用例里）。
 */
export const AI_TOKEN_USAGE_MIGRATION_ID = '0056_ai_token_usage'

export const aiTokenUsageMigrations: AgentPlatformMigration[] = [
  {
    id: AI_TOKEN_USAGE_MIGRATION_ID,
    up: `
      create table if not exists ai_token_usage (
        id                text primary key,
        at                text not null,
        unit              text not null check (unit in ('model-call','agent-turn')),
        task_kind         text not null check (task_kind in ('analysis','briefing','channel-reply','dispatch','other')),
        task_id           text,
        bot_id            text,
        actor_key         text,
        run_id            text,
        work_key          text,
        trace_id          text,
        provider_id       text not null,
        model_id          text not null,
        prompt_tokens     integer,
        completion_tokens integer,
        total_tokens      integer,
        cached_tokens     integer,
        duration_ms       integer,
        events            integer,
        tool_calls        integer,
        usage_state       text not null check (usage_state in ('ok','absent','failed')),
        usage_reason      text,
        reported_by       text check (reported_by in ('provider','dsbot-usage')),
        created_at        text not null,
        check (
          (usage_state = 'ok' and reported_by is not null and total_tokens is not null)
          or (usage_state = 'absent' and usage_reason is not null
                and prompt_tokens is null and completion_tokens is null
                and total_tokens is null and cached_tokens is null)
          or (usage_state = 'failed' and usage_reason is not null)
        )
      );

      create index if not exists ix_ai_token_usage_day on ai_token_usage (at desc);
      create index if not exists ix_ai_token_usage_bot_day on ai_token_usage (bot_id, at desc);
      create index if not exists ix_ai_token_usage_task on ai_token_usage (task_id, at desc);
    `
  }
]
