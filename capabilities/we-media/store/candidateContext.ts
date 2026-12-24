import type { DatabaseSync } from 'node:sqlite'

import {
  CANDIDATE_CONTEXT_DEFAULT_LIMIT,
  CANDIDATE_CONTEXT_MAX_LIMIT,
  CANDIDATE_CONTEXT_PREVIEW_CHARS,
  CANDIDATE_CONTEXT_SECTIONS,
  type CandidateContextActiveItem,
  type CandidateContextInput,
  type CandidateContextPage,
  type CandidateContextPoolItem,
  type CandidateContextPublishedItem,
  type CandidateContextResult,
  type CandidateContextSection,
  type CandidateContextSections,
  type CandidateContextSelf
} from '../contracts/candidateContext'
import { readCandidateBoard, readCandidateDetail } from './candidateRead'
import { checkPickPass } from './candidatePick'
import { gateStateOf } from './candidateGate'

type AnyCursor =
  | Readonly<{ s: 'pool'; enteredAt: number; id: string }>
  | Readonly<{ s: 'active' | 'published'; updatedAt: number; postId: string }>

function previewOf(text: string): string {
  return Array.from(text).slice(0, CANDIDATE_CONTEXT_PREVIEW_CHARS).join('')
}

function encodeCursor(cursor: AnyCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

function decodeCursor(raw: string | undefined, section: CandidateContextSection): AnyCursor | 'invalid' | undefined {
  if (raw === undefined) return undefined
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>
    if (section === 'pool') {
      if (value.s !== 'pool' || typeof value.enteredAt !== 'number' || typeof value.id !== 'string') return 'invalid'
      return { s: 'pool', enteredAt: value.enteredAt, id: value.id }
    }
    if (value.s !== section || typeof value.updatedAt !== 'number' || typeof value.postId !== 'string') return 'invalid'
    return { s: section, updatedAt: value.updatedAt, postId: value.postId }
  } catch {
    return 'invalid'
  }
}

function pageOf<T, Item>(
  all: readonly T[],
  cursor: AnyCursor | undefined,
  limit: number,
  isAfter: (item: T, cursor: AnyCursor) => boolean,
  cursorOf: (item: T) => AnyCursor,
  itemOf: (item: T) => Item
): CandidateContextPage<Item> {
  const after = cursor === undefined ? all : all.filter((item) => isAfter(item, cursor))
  const page = after.slice(0, limit)
  const hasMore = after.length > limit
  const last = page[page.length - 1]
  return Object.freeze({
    items: Object.freeze(page.map(itemOf)),
    total: all.length,
    ...(hasMore && last !== undefined ? { nextCursor: encodeCursor(cursorOf(last)) } : {})
  })
}

/** 初评/挑选只读同题上下文（§9.10.1）：全部可见项分页返回，不做关键词/相似度筛选、不返回全文/凭据。 */
export function readCandidateContext(
  database: DatabaseSync,
  input: CandidateContextInput,
  nowMs: number
): CandidateContextResult {
  const gateSessionId = input.gateSessionId
  const candidateId = input.candidateId
  const pickPass = input.pickPass
  const hasGate = gateSessionId !== undefined || candidateId !== undefined
  if (hasGate && pickPass !== undefined) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'auth' })
  }
  if (hasGate && (gateSessionId === undefined || candidateId === undefined)) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'gate-auth-required' })
  }
  if (!hasGate && pickPass === undefined) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'auth-required' })
  }
  if (input.section !== undefined && !CANDIDATE_CONTEXT_SECTIONS.includes(input.section)) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'section' })
  }
  if (input.cursor !== undefined && input.section === undefined) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'cursor-requires-section' })
  }
  let limit = CANDIDATE_CONTEXT_DEFAULT_LIMIT
  if (input.limit !== undefined) {
    if (!Number.isInteger(input.limit) || input.limit <= 0) {
      return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'limit' })
    }
    limit = Math.min(input.limit, CANDIDATE_CONTEXT_MAX_LIMIT)
  }

  let mode: 'gate' | 'pick'
  let self: CandidateContextSelf | undefined
  if (hasGate) {
    mode = 'gate'
    const detail = readCandidateDetail(database, candidateId!, nowMs)
    if (detail === null) return Object.freeze({ ok: false, reason: 'not-found' })
    const gate = gateStateOf(database, candidateId!)
    if (gate === undefined) return Object.freeze({ ok: false, reason: 'not-found' })
    if (gate.status !== 'pending_gate') {
      return Object.freeze({ ok: false, reason: 'conflict', currentStatus: gate.status })
    }
    if (gate.gateSessionId !== gateSessionId) {
      return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: gate.status })
    }
    self = Object.freeze({
      id: detail.id,
      pool: detail.pool,
      ...(detail.title === undefined ? {} : { title: detail.title }),
      ...(detail.url === undefined ? {} : { url: detail.url }),
      ...(detail.sourceLabel === undefined ? {} : { sourceLabel: detail.sourceLabel }),
      providerLabel: detail.providerLabel,
      enteredAt: detail.enteredAt
    })
  } else {
    mode = 'pick'
    const pass = pickPass ?? ''
    const failure = checkPickPass(database, pass, nowMs)
    if (failure !== undefined) return Object.freeze({ ok: false, reason: failure })
  }

  const requested: CandidateContextSection[] = input.section !== undefined
    ? [input.section]
    : mode === 'gate'
      ? ['pool', 'active', 'published']
      : ['active', 'published']

  const sections: Record<string, CandidateContextPage<unknown>> = {}

  for (const section of requested) {
    const cursor = decodeCursor(input.cursor, section)
    if (cursor === 'invalid') {
      return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'cursor' })
    }
    if (section === 'pool') {
      const board = readCandidateBoard(database, {}, nowMs)
      const allRows = [...board.pools.material.items, ...board.pools.view.items]
        .filter((row) => row.status === 'pooled' && row.writable && row.id !== candidateId)
        .sort((a, b) => b.enteredAt - a.enteredAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const toItem = (row: (typeof allRows)[number]): CandidateContextPoolItem => Object.freeze({
        id: row.id,
        pool: row.pool,
        ...(row.title === undefined ? {} : { title: row.title }),
        textPreview: previewOf(row.text),
        ...(row.url === undefined ? {} : { url: row.url }),
        ...(row.sourceLabel === undefined ? {} : { sourceLabel: row.sourceLabel }),
        ...(row.sourceRef === undefined ? {} : { sourceRef: row.sourceRef }),
        providerLabel: row.providerLabel,
        status: 'pooled' as const,
        validityState: row.validityState,
        enteredAt: row.enteredAt,
        ...(row.score === undefined ? {} : { score: row.score }),
        ...(row.eventKey === undefined ? {} : { eventKey: row.eventKey })
      })
      const poolCursor = cursor !== undefined && cursor.s === 'pool' ? cursor : undefined
      sections.pool = pageOf(
        allRows, poolCursor, limit,
        (row, value) => value.s === 'pool' && (row.enteredAt < value.enteredAt || (row.enteredAt === value.enteredAt && row.id > value.id)),
        (row) => ({ s: 'pool', enteredAt: row.enteredAt, id: row.id }),
        toItem
      )
      continue
    }
    const rows = (section === 'active'
      ? database.prepare(
        `select p.id as postId, coalesce(v.title, '') as title, p.state as state,
                p.origin_kind as originKind, p.origin_ref as originRef, p.updated_at as updatedAt,
                coalesce(v.body_text, '') as bodyText
           from publish_post p
           left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
          where p.state in ('writing','review','ready')
          order by p.updated_at desc, p.id asc`
      ).all()
      : database.prepare(
        `select p.id as postId, coalesce(v.title, '') as title,
                p.origin_kind as originKind, p.origin_ref as originRef, p.updated_at as updatedAt,
                coalesce(v.body_text, '') as bodyText
           from publish_post p
           left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
          where p.state = 'published'
          order by p.updated_at desc, p.id asc`
      ).all()) as ReadonlyArray<Record<string, unknown>>
    const prefix = section === 'active' ? 'active' : 'published'
    if (section === 'active') {
      const items = rows.map((raw): CandidateContextActiveItem => {
        const state = String(raw.state) as 'writing' | 'review' | 'ready'
        return Object.freeze({
          postId: String(raw.postId),
          title: String(raw.title ?? ''),
          state,
          boardState: state === 'writing' ? 'drafting' : 'reviewable',
          ...(typeof raw.originKind === 'string' && raw.originKind !== '' ? { originKind: raw.originKind } : {}),
          ...(typeof raw.originRef === 'string' && raw.originRef !== '' ? { originRef: raw.originRef } : {}),
          updatedAt: Number(raw.updatedAt),
          textPreview: previewOf(String(raw.bodyText ?? ''))
        })
      })
      sections[prefix] = pageOf(
        items, cursor, limit,
        (row, value) => value.s === 'active' && (row.updatedAt < value.updatedAt || (row.updatedAt === value.updatedAt && row.postId > value.postId)),
        (row) => ({ s: 'active', updatedAt: row.updatedAt, postId: row.postId }),
        (item: CandidateContextActiveItem) => item
      )
      continue
    }
    const items = rows.map((raw): CandidateContextPublishedItem => Object.freeze({
      postId: String(raw.postId),
      title: String(raw.title ?? ''),
      ...(typeof raw.originKind === 'string' && raw.originKind !== '' ? { originKind: raw.originKind } : {}),
      ...(typeof raw.originRef === 'string' && raw.originRef !== '' ? { originRef: raw.originRef } : {}),
      updatedAt: Number(raw.updatedAt),
      textPreview: previewOf(String(raw.bodyText ?? ''))
    }))
    sections[prefix] = pageOf(
      items, cursor, limit,
      (row, value) => value.s === 'published' && (row.updatedAt < value.updatedAt || (row.updatedAt === value.updatedAt && row.postId > value.postId)),
      (row) => ({ s: 'published', updatedAt: row.updatedAt, postId: row.postId }),
      (item: CandidateContextPublishedItem) => item
    )
  }

  return Object.freeze({
    ok: true,
    mode,
    ...(self === undefined ? {} : { self }),
    sections: Object.freeze(sections) as unknown as CandidateContextSections
  })
}
