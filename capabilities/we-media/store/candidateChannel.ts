import type { DatabaseSync } from 'node:sqlite'

import type { CandidateGateConclusion, CandidateValidityKind } from '../contracts/candidate'
import { normalizeCandidateUrl } from './candidateWrite'
import { parseStoredScoreDims } from './candidateScore'

/**
 * §9.14 频道 A：素材按 itemId（source_ref）或规范化 URL 查当前素材池可写未过期候选；
 * 只认 pooled+writable+未过期，命中返回候选 id（入池早的优先），不命中 undefined。
 */
export function findChannelPoolCandidate(
  database: DatabaseSync,
  input: Readonly<{ itemId?: string; url?: string }>,
  nowMs: number
): string | undefined {
  const itemId = input.itemId?.trim() ?? ''
  if (itemId !== '') {
    const hit = database.prepare(
      `select id from we_media_candidate
        where pool = 'material' and source_ref = ? and status = 'pooled' and can_write = 'writable'
          and (valid_until is null or valid_until > ?)
        order by entered_at asc, id asc limit 1`
    ).get(itemId, nowMs) as { id: string } | undefined
    if (hit !== undefined) return hit.id
  }
  const url = input.url?.trim() ?? ''
  if (url !== '') {
    const normalized = normalizeCandidateUrl(url)
    if (normalized !== undefined) {
      const hit = database.prepare(
        `select c.id as id from we_media_candidate_dedupe d
           join we_media_candidate c on c.id = d.candidate_id
          where d.key = ? and d.kind = 'url' and c.pool = 'material'
            and c.status = 'pooled' and c.can_write = 'writable'
            and (c.valid_until is null or c.valid_until > ?)
          order by c.entered_at asc, c.id asc limit 1`
      ).get(`url:${normalized}`, nowMs) as { id: string } | undefined
      if (hit !== undefined) return hit.id
    }
  }
  return undefined
}

/** §9.14 读当前 gate accept 结论：最近一条 gate decision 必须是 accept；读不到/旧池无结论→undefined。 */
export function candidateGateConclusion(
  database: DatabaseSync,
  candidateId: string
): CandidateGateConclusion | undefined {
  const raw = database.prepare(
    `select outcome, can_write, validity_kind, validity_hours, valid_until, reason,
            score_total, score_dims_json, decided_at
       from we_media_candidate_decision
      where candidate_id = ? and kind = 'gate'
      order by decided_at desc, id desc limit 1`
  ).get(candidateId) as Readonly<{
    outcome: string | null
    can_write: string | null
    validity_kind: string | null
    validity_hours: number | null
    valid_until: number | null
    reason: string | null
    score_total: number | null
    score_dims_json: string | null
    decided_at: number
  }> | undefined
  if (raw === undefined || raw.outcome !== 'accept' || raw.can_write !== 'writable') return undefined
  const validityKind: CandidateValidityKind = raw.validity_kind === 'duration' || raw.validity_kind === 'until_next_release'
    ? raw.validity_kind
    : 'none'
  const dims = parseStoredScoreDims(raw.score_dims_json)
  return Object.freeze({
    canWrite: 'writable' as const,
    validityKind,
    ...(raw.validity_hours === null ? {} : { validityHours: raw.validity_hours }),
    ...(raw.valid_until === null ? {} : { validUntil: raw.valid_until }),
    ...(raw.reason === null || raw.reason === '' ? {} : { reason: raw.reason }),
    ...(raw.score_total === null ? {} : { scoreTotal: raw.score_total }),
    ...(dims === undefined ? {} : { scoreDims: dims }),
    decidedAt: raw.decided_at
  })
}
