/**
 * 申猴 → 辰龙 交接记录库的表与索引 SQL（2026-12-24 从 monkeyHandoffStore.ts 抽出，store 控在体积门禁内）。
 */
export const MONKEY_HANDOFF_CREATE_SQL = `
  create table if not exists monkey_handoff (
    event_key text primary key,
    handoff_id text not null,
    handoff_kind text not null check (handoff_kind in ('event','lead')),
    source_kind text,
    source_ref_json text,
    message_id text,
    title text not null,
    subject text,
    fact text,
    type text,
    confirmation text,
    confirmed_at text,
    first_seen_at text not null,
    data_cutoff text not null,
    magnitude_tier text,
    sensitivity text,
    affected_instruments_json text not null default '[]',
    sources_json text not null default '[]',
    gaps_json text not null default '[]',
    reason text,
    reason_code text,
    handoff_decision text,
    interpretation_summary text,
    related_release_key text,
    deliveries_json text not null default '{}',
    revision integer not null default 1,
    created_at text not null,
    updated_at text not null
  );
  create index if not exists idx_monkey_handoff_kind_updated on monkey_handoff(handoff_kind, updated_at);
`
