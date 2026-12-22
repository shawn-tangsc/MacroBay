import type { DatabaseSync } from 'node:sqlite'

/**
 * 候选池两表（S2，技术方案 §三 3.2）：在现有 `publish-board.sqlite` 原地加表。
 * 不 drop / 不重建已有表；幂等（create table if not exists）；单事务。
 */
export function createCandidateSchema(database: DatabaseSync): void {
  database.exec('begin immediate')
  try {
    database.exec(`
      create table if not exists we_media_candidate (
        id                    text primary key,
        pool                  text not null check (pool in ('material','view')),
        content_kind          text not null check (content_kind in ('text','image','link')),
        text                  text not null default '',
        url                   text,
        image_ref             text,
        image_state           text not null default 'none' check (image_state in ('none','stored','failed')),
        image_error           text,
        title                 text,
        source_kind           text not null check (source_kind in ('news','analysis','published','external','user','unknown')),
        source_ref            text,
        source_label          text,
        source_published_at   integer,
        user_request          text,
        provider_kind         text not null check (provider_kind in ('module','agent','user')),
        provider_id           text not null,
        provider_label        text not null,
        event_at              integer,
        entered_at            integer not null,
        created_at            integer not null,
        updated_at            integer not null,
        status                text not null check (status in ('pending_gate','gate_failed','pooled','picked','used','stale','rejected','discarded')),
        status_reason         text,
        status_by             text,
        status_at             integer,
        can_write             text not null default 'writable' check (can_write in ('writable','unwritable')),
        validity_kind         text not null default 'none' check (validity_kind in ('duration','until_next_release','none')),
        validity_hours        integer,
        valid_until           integer,
        validity_reason       text,
        judged_at             integer,
        expired_at            integer,
        picked_post_id        text,
        picked_by             text,
        picked_at             integer,
        used_at               integer,
        gate_session_id       text,
        gate_claimed_at       integer,
        gate_attempts         integer not null default 0,
        gate_last_error       text,
        gate_last_attempt_at  integer,
        idempotency_key       text,
        content_hash          text not null
      );
      create index if not exists we_media_candidate_pool_status
        on we_media_candidate(status, pool, entered_at);
      create index if not exists we_media_candidate_picked
        on we_media_candidate(picked_post_id);
      create index if not exists we_media_candidate_idempotency
        on we_media_candidate(idempotency_key);
      create index if not exists we_media_candidate_valid_until
        on we_media_candidate(valid_until);

      create table if not exists we_media_candidate_decision (
        id                integer primary key autoincrement,
        candidate_id      text not null references we_media_candidate(id),
        kind              text not null check (kind in ('submit','gate','recheck','pick','used','unassign','discard','retry','expire')),
        from_status       text,
        to_status         text,
        outcome           text,
        can_write         text,
        validity_kind     text,
        validity_hours    integer,
        valid_until       integer,
        reason            text,
        decided_by_kind   text check (decided_by_kind in ('agent','user','module','system')),
        decided_by        text,
        session_id        text,
        decided_at        integer not null
      );
      create index if not exists we_media_candidate_decision_candidate
        on we_media_candidate_decision(candidate_id, decided_at, id);
    `)
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
