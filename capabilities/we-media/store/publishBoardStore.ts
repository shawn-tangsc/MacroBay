import type { DatabaseSync } from 'node:sqlite'

import { migratePostCircleColumns, migratePublishBoardColumns } from './publishBoardMigrations'

import { fillOpenedVersionRow, openPostRow, setPostStateRow } from './publishBoardOpenedPost'
import { listPublishBoardPosts } from './publishBoardList'
import type { PostBoardListData } from '../contracts/postBoardList'
import { writerDisplayName } from '../agents/writerNames'
import type { CandidateBoardData, CandidateBoardInput, CandidateDetail } from '../contracts/candidate'
import { createCandidateSchema } from './candidateSchema'
import { readCandidateBoard, readCandidateDetail } from './candidateRead'
import {
  decideCandidate,
  discardCandidate,
  expireCandidates,
  retryCandidate,
  submitCandidate
} from './candidateWrite'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateDiscardResult,
  CandidateExpireResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import {
  publishPostStates,
  toBoardState,
  type AppendVersionInput,
  type CreatePostInput,
  type PublishAttemptResult,
  type PublishAttemptView,
  type PublishPostState,
  type PublishPostSummary,
  type PublishPostView
} from '../contracts/publishBoard'

/**
 * 发帖看板的三张表 + 写口（设计 §5.34）：`publish_post`（一帖一行）／`publish_post_version`（一版一行）
 * ／`publish_post_evidence`（一条证据一行），另加 `publish_delivery_attempt`（每次尝试一行）。
 *
 * **写口判「能不能存」，不判「写得好不好」**（用户 2026-12-10）：这里没有任何标题长度、标签数、
 * 表情数、五段齐不齐的判据——tag 数 0、标题 30 字、emoji 0 个的稿子**必须**照样入库（S20-10）。
 * 会失败的原因只有两种：结构与引用坏了（字段缺失、外键对不上）。
 *
 * **状态对外只走 `toBoardState()`**：`listPosts`/`getPost` 返回的 `boardState` 是它的返回值，
 * 数据层原始值另存一份给内部用，界面不许拿（S20-15～17）。
 */

const STATES_SQL = publishPostStates.map((state) => `'${state}'`).join(', ')
const ATTEMPT_RESULTS_SQL = "'sent', 'failed', 'unconfirmed'"

export function createPublishBoardSchema(database: DatabaseSync): void {
  // 旧库要先补列再建索引：`create index ... on publish_post(origin_ref)` 在缺列的旧表上会直接失败。
  migratePostCircleColumns(database)
  database.exec(`
    create table if not exists publish_post (
      id               text primary key,
      created_at       integer not null,
      updated_at       integer not null,
      origin_kind      text not null,
      origin_ref       text,
      circle           text,
      symbols_json     text,
      audience_text    text,
      group_name       text,
      group_room_id    text,
      group_fallback   integer not null default 0,
      draft_source     text not null default 'board',
      state            text not null,
      current_version  integer not null default 1,
      check (state in (${STATES_SQL})),
      check (draft_source in ('board','chat-paste'))
    );
    create index if not exists publish_post_origin  on publish_post(origin_ref);
    create index if not exists publish_post_state   on publish_post(state, updated_at);
    create index if not exists publish_post_created on publish_post(created_at);

    create table if not exists publish_post_version (
      post_id                text not null references publish_post(id),
      version                integer not null,
      created_at             integer not null,
      title                  text not null,
      body_json              text not null,
      body_text              text not null,
      content_hash           text not null,
      segment_positions_json text,
      persona_sentence_pos   integer,
      ai_flavor_hits_json    text,
      hook_point             text,
      judgment               text,
      opinion_source_json    text,
      counter_evidence_json  text,
      invalidation           text,
      persona_text           text,
      persona_json           text,
      writer                 text,
      writer_fallback        integer not null default 0,
      origin                 text not null,
      editor                 text not null,
      edited_at              integer,
      sealed_at              integer,
      superseded_by          integer,
      primary key (post_id, version),
      check (editor in ('writer','reader'))
    );

    create table if not exists publish_post_evidence (
      post_id        text not null,
      version        integer not null,
      seq            integer not null,
      kind           text not null,
      token_ref      text,
      ref_id         text not null,
      as_of          integer,
      snapshot_id    text,
      snapshot_hash  text,
      scored_at      integer,
      quote          text,
      reader_entered integer not null default 0,
      primary key (post_id, version, seq),
      foreign key (post_id, version) references publish_post_version(post_id, version),
      check (kind in ('fact','quote'))
    );
    create index if not exists publish_post_evidence_ref on publish_post_evidence(post_id, version);
    create unique index if not exists publish_post_evidence_token
      on publish_post_evidence(post_id, version, token_ref) where token_ref is not null;

    create table if not exists publish_delivery_attempt (
      post_id             text not null,
      version             integer not null,
      channel_id          text not null,
      attempt_no          integer not null,
      at                  integer not null,
      result              text not null,
      failure_code        text,
      external_message_id text,
      sent_at             integer,
      primary key (post_id, version, channel_id, attempt_no),
      check (result in (${ATTEMPT_RESULTS_SQL}))
    );
  `)
  migratePublishBoardColumns(database)
  createCandidateSchema(database)
}

export type PublishBoardStore = Readonly<{
  createPost: (input: CreatePostInput) => void
  /** 开单即落行＋v1 空版本（2026-12-13：进行中的单在库里什么都没有，抽屉只能「数据未上报」）。 */
  openPost: (input: Readonly<{ id: string; at?: number; originRef?: string }>) => 'opened' | 'existing'
  /** 推进数据层状态；行不存在返回 `absent`，不凭空造。 */
  setPostState: (postId: string, state: PublishPostState, nowMs?: number) => 'updated' | 'absent'
  /** 发布那一刻补全开单时那行空版本（不插第二行，也不冲掉已写的 timeline）。 */
  fillOpenedVersion: (input: AppendVersionInput) => 'filled' | 'absent'
  /** 追加一版 + 它的证据（同一事务）。已存在 → 返回 `existing`，**不覆盖**。 */
  appendVersion: (input: AppendVersionInput) => 'written' | 'existing'
  /**
   * 一次投递尝试一行（只增不改）。同 `(post_id, version, channel_id, attempt_no)` 重复 → `existing`。
   *
   * 表里没有 `judgment` 列（按判断反查走 `version.judgment` 的 join），也没有
   * `failure_message` / `source_links` 列；本笔不改 schema，这三个入参只作调用方对齐、不落库。
   */
  appendAttempt: (input: Readonly<{
    postId: string
    version: number
    judgmentRef?: string
    attemptedAt: number
    channelId: string
    result: PublishAttemptResult
    failureCode?: string
    failureMessage?: string
    attemptNo: number
    externalMessageId?: string
    sourceLinks?: readonly string[]
  }>) => 'written' | 'existing'
  listPosts: (input?: Readonly<{ limit?: number }>) => readonly PublishPostSummary[]
  /** 发帖两列（在编订单 / 已发成帖）只读列表：只返 writing / published，按更新时间倒序。 */
  listBoardPosts: () => PostBoardListData
  /** 候选两池只读（S2，服务时钟派生 validityState；读口不含已过期）。 */
  candidateBoard: (input?: CandidateBoardInput) => CandidateBoardData
  /** 候选详情只读（任意状态；不存在 = null）。 */
  candidateDetail: (id: string) => CandidateDetail | null
  /** S3 入池唯一写口（pending_gate + submit 留痕；幂等）。 */
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  /** S3 初判决定（CAS pending_gate；shape 校验）。 */
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  /** S3 丢弃/作废（只允许未成单候选）。 */
  discardCandidate: (input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) => CandidateDiscardResult
  /** S3 判定未成重试（gate_failed → pending_gate）。 */
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string }>) => CandidateRetryResult
  /** S3 到期移出（pooled 且 valid_until <= now → expired + decision expire）。 */
  expireCandidates: () => CandidateExpireResult
  /** 所有已落库的群名（一帖一群判重名用：同题材两单不许同名）。 */
  listGroupNames: () => readonly string[]
  /** 本单换群名（重放遇到旧命名群 `一帖·…` 时另建新群，旧群一个字节不动）。 */
  setGroupName: (postId: string, groupName: string, nowMs?: number) => void
  /** 第一次按名读到群 id 时回填（2026-12-13）：之后按 id 读，重名也不会读错群。 */
  setGroupRoomId: (postId: string, roomId: string, nowMs?: number) => void
  /** 把留痕三段（群内发言／开工卡／审稿结论）补进这一版的 segment_positions。 */
  setVersionTraces: (postId: string, version: number, traces: Readonly<Record<string, unknown>>) => void
  /** 读回这一版的留痕（含 `groupCard`／`groupChat`／`groupReview`／`arguments`／`emotion`）；没有这一版 → null。 */
  getVersionTraces: (postId: string, version?: number) => Readonly<Record<string, unknown>> | null
  getPost: (postId: string, version?: number) => PublishPostView | null
  recentAttempts: (limit?: number) => readonly PublishAttemptView[]
  /**
   * 某一单（或某一单的某一版）的投递尝试，按时刻升序、同刻按尝试号。
   * 殿抽屉「发布与投递」读它：读者问的是「这一单发没发出去」，不是「最近发过什么」。
   */
  attemptsOf: (postId: string, version?: number) => readonly PublishAttemptView[]
  attemptsByJudgment: (judgmentRef: string) => readonly PublishAttemptView[]
}>

export function createPublishBoardStore(database: DatabaseSync, now: () => number = () => Date.now()): PublishBoardStore {
  createPublishBoardSchema(database)

  const at = (value?: number): number => value ?? now()

  return Object.freeze({
    createPost(input) {
      const at0 = at(input.now)
      database.prepare(
        `insert into publish_post (id, created_at, updated_at, origin_kind, origin_ref, circle, symbols_json, audience_text, group_name, group_fallback, draft_source, state, current_version)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        input.id, at0, at0, input.originKind, input.originRef ?? null, input.circle ?? null,
        input.symbols === undefined ? null : JSON.stringify(input.symbols), input.audienceText ?? null,
        input.groupName ?? null, input.groupFallback ?? 0,
        input.draftSource ?? 'board', input.state ?? 'proposed'
      )
    },

    openPost: (input) => openPostRow(database, { id: input.id, at: at(input.at), ...(input.originRef === undefined ? {} : { originRef: input.originRef }) }),
    setPostState: (postId, state, nowMs) => setPostStateRow(database, postId, state, at(nowMs)),
    fillOpenedVersion: (input) => fillOpenedVersionRow(database, input),

    appendVersion(input) {
      const exists = database.prepare('select 1 as found from publish_post_version where post_id = ? and version = ?')
        .get(input.postId, input.version)
      if (exists !== undefined) return 'existing'

      const at0 = at(input.now)
      database.exec('begin immediate')
      try {
        database.prepare(
          `insert into publish_post_version (
             post_id, version, created_at, title, body_json, body_text, content_hash,
             segment_positions_json, persona_sentence_pos, ai_flavor_hits_json, hook_point, judgment,
             opinion_source_json, counter_evidence_json, invalidation, persona_text, persona_json,
             writer, writer_fallback, origin, editor, edited_at
           ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          input.postId, input.version, at0, input.title, input.bodyJson, input.bodyText, input.contentHash,
          input.segmentPositionsJson ?? null, input.personaSentencePos ?? null, input.aiFlavorHitsJson ?? '[]',
          input.hookPoint ?? null, input.judgment ?? null, input.opinionSourceJson ?? null,
          input.counterEvidenceJson ?? '[]', input.invalidation ?? null, input.personaText ?? null,
          input.personaJson ?? null, input.writer ?? null, input.writerFallback ?? 0,
          input.origin, input.editor, at0
        )
        const insertEvidence = database.prepare(
          `insert into publish_post_evidence (post_id, version, seq, kind, token_ref, ref_id, as_of, snapshot_id, snapshot_hash, scored_at, quote, reader_entered)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        let seq = 0
        for (const evidence of input.evidence ?? []) {
          seq += 1
          insertEvidence.run(
            input.postId, input.version, seq, evidence.kind, evidence.tokenRef ?? null, evidence.refId,
            evidence.asOf ?? null, evidence.snapshotId ?? null, evidence.snapshotHash ?? null,
            evidence.scoredAt ?? null, evidence.quote ?? null, evidence.readerEntered ?? 0
          )
        }
        database.prepare(
          'update publish_post set current_version = max(current_version, ?), updated_at = ? where id = ?'
        ).run(input.version, at0, input.postId)
        database.exec('commit')
        return 'written'
      } catch (error) {
        database.exec('rollback')
        throw error
      }
    },

    appendAttempt(input) {
      const inserted = database.prepare(
        `insert or ignore into publish_delivery_attempt
           (post_id, version, channel_id, attempt_no, at, result, failure_code, external_message_id, sent_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.postId, input.version, input.channelId, input.attemptNo, input.attemptedAt,
        input.result, input.failureCode ?? null, input.externalMessageId ?? null,
        input.result === 'sent' ? input.attemptedAt : null
      )
      return Number(inserted.changes) > 0 ? 'written' : 'existing'
    },

    listPosts(input = {}) {
      const limit = Math.max(1, Math.min(input.limit ?? 50, 200))
      const rows = database.prepare(
        `select p.id, p.state, p.current_version, p.origin_ref, p.group_name, p.group_fallback, v.title
           from publish_post p
           left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
          order by p.updated_at desc
          limit ?`
      ).all(limit) as ReadonlyArray<Record<string, unknown>>
      return rows.map((row) => summaryOf(row))
    },

    listBoardPosts() {
      return listPublishBoardPosts(database)
    },

    candidateBoard(input = {}) {
      return readCandidateBoard(database, input, now())
    },

    candidateDetail(id) {
      return readCandidateDetail(database, id, now())
    },

    submitCandidate(input) {
      return submitCandidate(database, input, now())
    },

    decideCandidate(input) {
      return decideCandidate(database, input, now())
    },

    discardCandidate(input) {
      return discardCandidate(database, input, now())
    },

    retryCandidate(input) {
      return retryCandidate(database, input, now())
    },

    expireCandidates() {
      return expireCandidates(database, now())
    },

    listGroupNames() {
      const rows = database.prepare(
        'select group_name from publish_post where group_name is not null and group_name <> \'\''
      ).all() as ReadonlyArray<Record<string, unknown>>
      return rows.map((row) => String(row.group_name))
    },

    setGroupName(postId, groupName, nowMs) {
      database.prepare('update publish_post set group_name = ?, updated_at = ? where id = ?')
        .run(groupName, at(nowMs), postId)
    },

    setGroupRoomId(postId, roomId, nowMs) {
      database.prepare('update publish_post set group_room_id = ?, updated_at = ? where id = ?')
        .run(roomId, at(nowMs), postId)
    },

    setVersionTraces(postId, version, traces) {
      const row = database.prepare('select segment_positions_json from publish_post_version where post_id = ? and version = ?')
        .get(postId, version) as Record<string, unknown> | undefined
      if (row === undefined) return
      let positions: Record<string, unknown> = {}
      try { positions = JSON.parse(String(row.segment_positions_json ?? '{}')) as Record<string, unknown> } catch { positions = {} }
      for (const [key, value] of Object.entries(traces)) positions[key] = value
      const updated = database.prepare('update publish_post_version set segment_positions_json = ? where post_id = ? and version = ?')
        .run(JSON.stringify(positions), postId, version)
      // UPDATE 0 行＝这一版还没建出来：留痕写了个寂寞，必须留证据（2026-12-12 S1ER traces 全空）。
      if (Number(updated.changes ?? 0) === 0) {
        console.warn(JSON.stringify({ marker: 'publish-board-traces-row-missing', postId, version }))
      }
    },

    getVersionTraces(postId, version) {
      // 不传版本就读当前版：留痕是给「这一版为什么写成这样」查的，默认看最新那版。
      const wanted = version ?? Number((database.prepare('select current_version from publish_post where id = ?')
        .get(postId) as Record<string, unknown> | undefined)?.current_version ?? 0)
      if (!Number.isFinite(wanted) || wanted <= 0) return null
      const row = database.prepare('select segment_positions_json from publish_post_version where post_id = ? and version = ?')
        .get(postId, wanted) as Record<string, unknown> | undefined
      if (row === undefined) return null
      try {
        const parsed = JSON.parse(String(row.segment_positions_json ?? '{}')) as unknown
        return Object.freeze(typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {})
      } catch { return Object.freeze({}) }
    },

    getPost(postId, version) {
      const post = database.prepare(
        'select id, state, current_version, origin_ref, audience_text, group_name, group_fallback, updated_at from publish_post where id = ?'
      ).get(postId) as Record<string, unknown> | undefined
      if (post === undefined) return null
      const wanted = version ?? Number(post.current_version)
      const row = database.prepare('select * from publish_post_version where post_id = ? and version = ?')
        .get(postId, wanted) as Record<string, unknown> | undefined
      if (row === undefined) return null
      const evidence = database.prepare(
        `select seq, kind, token_ref, ref_id, as_of, snapshot_hash, quote
           from publish_post_evidence where post_id = ? and version = ? order by seq asc`
      ).all(postId, wanted) as ReadonlyArray<Record<string, unknown>>
      return Object.freeze({
        postId,
        groupName: optionalString(post.group_name),
        groupRoomId: optionalString(post.group_room_id),
        groupFallback: Number(post.group_fallback ?? 0) === 1 ? 1 : 0,
        updatedAt: Number(post.updated_at),
        bodyChars: [...String(row.body_text)].length,
        state: post.state as PublishPostState,
        boardState: toBoardState(post.state as PublishPostState),
        currentVersion: Number(post.current_version),
        originRef: post.origin_ref === null ? undefined : String(post.origin_ref),
        audienceText: post.audience_text === null ? undefined : String(post.audience_text),
        version: Object.freeze({
          version: Number(row.version),
          title: String(row.title),
          bodyText: String(row.body_text),
          contentHash: String(row.content_hash),
          personaText: optionalString(row.persona_text),
          personaJson: optionalString(row.persona_json),
          writer: optionalString(row.writer),
          writerFallback: Number(row.writer_fallback ?? 0) === 1 ? 1 : 0,
          personaSentencePos: row.persona_sentence_pos === null ? undefined : Number(row.persona_sentence_pos),
          judgment: optionalString(row.judgment),
          hookPoint: optionalString(row.hook_point)
        }),
        evidence: evidence.map((item) => Object.freeze({
          seq: Number(item.seq),
          kind: item.kind as 'fact' | 'quote',
          tokenRef: optionalString(item.token_ref),
          refId: String(item.ref_id),
          asOf: item.as_of === null ? undefined : Number(item.as_of),
          snapshotHash: optionalString(item.snapshot_hash),
          quote: optionalString(item.quote)
        }))
      })
    },

    recentAttempts(limit = 50) {
      const rows = database.prepare(
        'select * from publish_delivery_attempt order by at desc, attempt_no desc limit ?'
      ).all(Math.max(1, Math.min(limit, 200))) as ReadonlyArray<Record<string, unknown>>
      return rows.map(attemptOf)
    },

    attemptsOf(postId, version) {
      const rows = (version === undefined
        ? database.prepare(
          'select * from publish_delivery_attempt where post_id = ? order by at asc, attempt_no asc'
        ).all(postId)
        : database.prepare(
          'select * from publish_delivery_attempt where post_id = ? and version = ? order by at asc, attempt_no asc'
        ).all(postId, version)) as ReadonlyArray<Record<string, unknown>>
      return rows.map(attemptOf)
    },

    attemptsByJudgment(judgmentRef) {
      const rows = database.prepare(
        `select a.* from publish_delivery_attempt a
           join publish_post_version v on v.post_id = a.post_id and v.version = a.version
          where v.judgment = ?
          order by a.at asc, a.attempt_no asc`
      ).all(judgmentRef) as ReadonlyArray<Record<string, unknown>>
      return rows.map(attemptOf)
    }
  })
}

function optionalString(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : String(value)
}

function summaryOf(row: Record<string, unknown>): PublishPostSummary {
  const state = row.state as PublishPostState
  return Object.freeze({
    postId: String(row.id),
    groupName: optionalString(row.group_name),
    groupRoomId: optionalString(row.group_room_id),
    groupFallback: Number(row.group_fallback ?? 0) === 1 ? 1 : 0,
    state,
    boardState: toBoardState(state),
    currentVersion: Number(row.current_version),
    title: optionalString(row.title),
    originRef: optionalString(row.origin_ref)
  })
}

function attemptOf(row: Record<string, unknown>): PublishAttemptView {
  return Object.freeze({
    postId: String(row.post_id),
    version: Number(row.version),
    channelId: String(row.channel_id),
    attemptNo: Number(row.attempt_no),
    result: row.result as PublishAttemptView['result'],
    failureCode: optionalString(row.failure_code),
    externalMessageId: optionalString(row.external_message_id),
    sentAt: row.sent_at === null ? undefined : Number(row.sent_at),
    at: Number(row.at)
  })
}
