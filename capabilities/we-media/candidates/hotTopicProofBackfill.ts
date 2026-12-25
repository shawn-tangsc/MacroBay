import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  hotTopicProofLineOf,
  isValidHotTopicProof,
  type EnsureHotTopicProofInput,
  type EnsureHotTopicProofResult,
  type HotTopicProof
} from '@capabilities/intelligence/browser'

import type { CandidateDiscardResult, CandidateEnrichInput, CandidateEnrichResult } from '../contracts/candidateWrite'
import type { PostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import { CANDIDATE_TEXT_MAX_CHARS } from '../store/candidateWrite'
import type {
  HotTopicProofBackfillSnapshot,
  HotTopicProofBackfillTarget
} from '../store/candidateHotTopicBackfill'
import { currentCandidateToolPort } from './candidateToolPorts'

/**
 * 旧未采用热点候选一次性补证/撤下（#85 §5.2）。
 *
 * 只处理 `square-hot-topic:%` 且 `pending_gate`/`pooled` 的旧候选；`gate_session_id` 非空跳过；
 * picked/used/已成帖/gate_failed/rejected 不在读口范围、不动。动候选前先写 0600 备份 + 审计，
 * 备份失败/无 dataDir 则整轮不写候选（fail-closed）；重跑只处理仍未处理候选，不重复备份。
 * 触发复用既有 5 分钟候选来源同步 job，不新增 job/定时器。
 */
export type HotTopicProofBackfillLog = (entry: Readonly<{
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  metadata?: Readonly<Record<string, unknown>>
}>) => Promise<void> | void

export type HotTopicProofBackfillResult = Readonly<{
  processed: number
  backedUp: number
  enriched: number
  discarded: number
  skipped: number
  unavailable: number
  failed: number
}>

export type HotTopicProofBackfillInput = Readonly<{
  port: PostCandidateSourceReadPort
  log: HotTopicProofBackfillLog
  now?: () => number
  dataDir?: string
  runId?: string
  listTargets?: () => readonly HotTopicProofBackfillTarget[]
  snapshot?: (candidateIds: readonly string[]) => HotTopicProofBackfillSnapshot
  enrich?: (input: CandidateEnrichInput) => CandidateEnrichResult | undefined
  discard?: (input: Readonly<{
    candidateId: string; reason: string; decidedBy?: string
    decidedByKind?: 'agent' | 'user' | 'module' | 'system'
  }>) => CandidateDiscardResult
}>

let configuredDataDir: string | undefined

export function setHotTopicProofBackfillDataDir(dataDir: string | undefined): void {
  configuredDataDir = dataDir
}

export function currentHotTopicProofBackfillDataDir(): string | undefined {
  return configuredDataDir
}

type PlannedAction = Readonly<{
  target: HotTopicProofBackfillTarget
  slug: string
  proofState: string
  proof?: HotTopicProof
  action: 'enrich' | 'discard' | 'skip' | 'leave'
  reason: string | null
  newText?: string
  newUrl?: string
}>

function slugOfTarget(target: HotTopicProofBackfillTarget): string {
  const prefix = 'square-hot-topic:'
  return target.sourceRef.startsWith(prefix) ? target.sourceRef.slice(prefix.length).trim() : target.sourceRef.trim()
}

function parseRankOf(text: string): number {
  const matched = /币安广场热榜第\s*(\d+)\s*名/u.exec(text)
  return matched === null ? 0 : Number(matched[1])
}

function parseViewsOf(text: string): number | undefined {
  const matched = /浏览\s*([\d,]+)/u.exec(text)
  if (matched === null) return undefined
  const value = Number(matched[1]!.replace(/,/g, ''))
  return Number.isFinite(value) ? value : undefined
}

/** 旧候选补证后的 text：事实行 → 来源/证据行 →（已有解读/发帖理由原样保留）。 */
export function hotTopicProofBackfilledTextOf(previousText: string, proof: HotTopicProof): string {
  const proofLine = hotTopicProofLineOf(proof)
  const trimmed = previousText.trim()
  if (trimmed === '') return proofLine
  const paragraphs = trimmed.split(/\n{2,}/u)
  const existingProofIndex = paragraphs.findIndex(paragraph => paragraph.startsWith('来源：'))
  if (existingProofIndex >= 0) {
    const next = [...paragraphs]
    next[existingProofIndex] = proofLine
    return next.join('\n\n')
  }
  const hasFactLine = /币安广场热榜第\s*\d+\s*名/u.test(paragraphs[0] ?? '')
  if (hasFactLine) return [paragraphs[0]!, proofLine, ...paragraphs.slice(1)].join('\n\n')
  return [proofLine, trimmed].join('\n\n')
}

function auditEntryOf(
  runId: string,
  planned: PlannedAction,
  override?: Readonly<{ action?: PlannedAction['action']; reason?: string | null; outcome?: string }>
): Record<string, unknown> {
  return {
    runId,
    slug: planned.slug,
    candidateId: planned.target.id,
    state: planned.target.status,
    proofState: planned.proofState,
    previousStatus: planned.target.status,
    previousUrl: planned.target.url ?? null,
    newUrl: planned.newUrl ?? null,
    action: override?.action === undefined ? planned.action : override.action,
    reason: override?.reason === undefined ? planned.reason : override.reason,
    ...(override?.outcome === undefined ? {} : { outcome: override.outcome })
  }
}

function reusableBackupPath(backupDir: string, snapshot: HotTopicProofBackfillSnapshot): string | undefined {
  let names: string[]
  try {
    names = readdirSync(backupDir)
  } catch {
    return undefined
  }
  const targetCandidates = JSON.stringify(snapshot.candidates)
  const targetDecisions = JSON.stringify(snapshot.decisions)
  for (const name of names) {
    if (!name.startsWith('we-media-hot-topic-proof-backfill-') || !name.endsWith('.json') || name.endsWith('.audit.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(backupDir, name), 'utf8')) as {
        candidates?: unknown; decisions?: unknown
      }
      if (JSON.stringify(parsed.candidates) === targetCandidates && JSON.stringify(parsed.decisions) === targetDecisions) {
        return join(backupDir, name)
      }
    } catch {
      // 损坏的旧备份不能当本批备份用
    }
  }
  return undefined
}

export async function runHotTopicProofBackfill(input: HotTopicProofBackfillInput): Promise<HotTopicProofBackfillResult> {
  const nowMs = (input.now ?? Date.now)()
  const runId = input.runId ?? `hot-topic-proof-backfill:${new Date(nowMs).toISOString()}`
  const empty: HotTopicProofBackfillResult = {
    processed: 0, backedUp: 0, enriched: 0, discarded: 0, skipped: 0, unavailable: 0, failed: 0
  }
  const listTargets = input.listTargets ?? (() => currentCandidateToolPort()?.listHotTopicProofBackfillTargets() ?? [])
  const targets = listTargets()
  if (targets.length === 0) return empty
  const ensure = input.port.ensureHotTopicProof
  if (ensure === undefined) {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill skipped: ensure port unwired',
      metadata: { marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'ensure-unwired', candidates: targets.length }
    })
    return { ...empty, processed: targets.length, skipped: targets.length }
  }

  const planned: PlannedAction[] = []
  for (const target of targets) {
    const slug = slugOfTarget(target)
    if (target.gateSessionId !== undefined && target.gateSessionId.trim() !== '') {
      planned.push({ target, slug, proofState: 'skipped', action: 'skip', reason: 'gate-in-flight' })
      continue
    }
    const topicTag = (target.sourceLabel ?? target.title ?? slug).trim() || slug
    const enteredMs = Number.isFinite(target.enteredAt) && target.enteredAt > 0 ? target.enteredAt : nowMs
    const request: EnsureHotTopicProofInput = {
      slug,
      topicTag,
      topicUrl: target.url?.trim() ?? '',
      rank: parseRankOf(target.text),
      ...(parseViewsOf(target.text) === undefined ? {} : { discussingCount: parseViewsOf(target.text) }),
      firstSeenAt: new Date(enteredMs).toISOString()
    }
    let result: EnsureHotTopicProofResult
    try {
      result = await ensure(request)
    } catch (error) {
      planned.push({
        target, slug, proofState: 'error', action: 'leave', reason: 'ensure-failed'
      })
      await input.log({
        level: 'warn', message: 'Hot topic proof backfill ensure failed',
        metadata: {
          marker: 'mi.we-media.hot-topic-proof-backfill', runId, slug, candidateId: target.id,
          message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
        }
      })
      continue
    }
    if (result.state === 'proven' && isValidHotTopicProof(result.proof)) {
      const newText = hotTopicProofBackfilledTextOf(target.text, result.proof)
      const newUrl = result.proof.sourceUrl
      if ([...newText].length > CANDIDATE_TEXT_MAX_CHARS) {
        // 证据不截断、不写候选、不建备份；只记诊断，避免每 5 分钟重复备份同一批。
        planned.push({
          target, slug, proofState: 'proven', proof: result.proof, action: 'leave',
          reason: 'candidate-text-too-long'
        })
        continue
      }
      if (newText === target.text && newUrl === (target.url ?? '')) {
        // 已补写完成（新候选天然满足，或补证后的下一轮）：静默跳过，不每 5 分钟重复写审计/备份。
        continue
      } else {
        planned.push({
          target, slug, proofState: 'proven', proof: result.proof, action: 'enrich', reason: null,
          newText, newUrl
        })
      }
    } else if (result.state === 'unavailable') {
      planned.push({
        target, slug, proofState: 'unavailable', action: 'leave', reason: result.reason
      })
    } else if (result.state === 'exhausted') {
      planned.push({
        target, slug, proofState: 'exhausted', action: 'discard', reason: 'hot-topic-proof-unavailable'
      })
    } else if (result.state === 'proven') {
      planned.push({
        target, slug, proofState: 'proven-shape-invalid', action: 'leave', reason: 'proof-shape-invalid'
      })
    } else {
      planned.push({
        target, slug, proofState: result.state, action: 'discard', reason: 'hot-topic-proof-unproven'
      })
    }
  }

  for (const item of planned) {
    await input.log({
      level: 'info', message: 'Hot topic proof backfill planned',
      metadata: {
        marker: 'mi.we-media.hot-topic-proof-backfill',
        ...auditEntryOf(runId, item)
      }
    })
  }

  const actionable = planned.filter(item => item.action === 'enrich' || item.action === 'discard')
  if (actionable.length === 0) {
    return {
      ...empty,
      processed: targets.length,
      skipped: planned.filter(item => item.action === 'skip').length,
      unavailable: planned.filter(item => item.action === 'leave').length
    }
  }

  const dataDir = input.dataDir ?? configuredDataDir
  if (dataDir === undefined || dataDir.trim() === '') {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill skipped: backup dataDir unavailable',
      metadata: { marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'data-dir-unavailable' }
    })
    return { ...empty, processed: targets.length, failed: actionable.length }
  }
  const snapshotOf = input.snapshot
    ?? ((ids: readonly string[]) => currentCandidateToolPort()?.snapshotHotTopicProofBackfill(ids))
  let snapshot: HotTopicProofBackfillSnapshot | undefined
  try {
    snapshot = snapshotOf(actionable.map(item => item.target.id))
  } catch (error) {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill snapshot failed',
      metadata: {
        marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'snapshot-failed',
        message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      }
    })
    snapshot = undefined
  }
  if (snapshot === undefined || snapshot.candidates.length !== actionable.length) {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill skipped: incomplete backup snapshot',
      metadata: { marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'snapshot-incomplete' }
    })
    return { ...empty, processed: targets.length, failed: actionable.length }
  }
  const backupDir = join(dataDir, 'backups')
  const utcStamp = new Date(nowMs).toISOString().replace(/[:.]/gu, '-')
  let baseName = `we-media-hot-topic-proof-backfill-${utcStamp}`
  if (existsSync(join(backupDir, `${baseName}.json`))) baseName = `${baseName}-${runId.replace(/[^a-zA-Z0-9_-]/gu, '_').slice(-24)}`
  let backupPath = join(backupDir, `${baseName}.json`)
  const auditPath = join(backupDir, `${baseName}.audit.json`)
  try {
    mkdirSync(backupDir, { recursive: true })
    const reusable = reusableBackupPath(backupDir, snapshot)
    if (reusable !== undefined) {
      // 同一批旧行已备份过（如此前 enrich 失败）：复用压好的备份，不每 5 分钟重复备份。
      backupPath = reusable
    } else {
      writeFileSync(backupPath, JSON.stringify({
        kind: 'we-media-hot-topic-proof-backfill',
        runId,
        createdAt: new Date(nowMs).toISOString(),
        backupPath,
        candidates: snapshot.candidates,
        decisions: snapshot.decisions,
        rollback: 'Restore we_media_candidate columns from candidates[] and delete decisions inserted for this run (decided_by=hot-topic-proof-backfill) when rolling back manually.'
      }, null, 2), { mode: 0o600 })
      chmodSync(backupPath, 0o600)
    }
    writeFileSync(auditPath, JSON.stringify({
      kind: 'we-media-hot-topic-proof-backfill-audit',
      runId,
      createdAt: new Date(nowMs).toISOString(),
      backupPath,
      entries: planned.map(item => auditEntryOf(runId, item))
    }, null, 2), { mode: 0o600 })
    chmodSync(auditPath, 0o600)
  } catch (error) {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill backup write failed; no candidate changed',
      metadata: {
        marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'backup-write-failed',
        message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      }
    })
    return { ...empty, processed: targets.length, failed: actionable.length }
  }

  const enrich = input.enrich ?? ((candidate: CandidateEnrichInput) => currentCandidateToolPort()?.enrichCandidate(candidate))
  const discard = input.discard
    ?? ((candidate: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) =>
      currentCandidateToolPort()?.discardCandidate(candidate))
  let enriched = 0
  let discarded = 0
  let failed = 0
  const outcomes = new Map<string, string>()
  for (const item of actionable) {
    let outcome: string
    if (item.action === 'enrich') {
      let result: CandidateEnrichResult | undefined
      try {
        result = enrich({
          sourceRef: item.target.sourceRef,
          text: item.newText!,
          url: item.newUrl!
        })
      } catch (error) {
        await input.log({
          level: 'warn', message: 'Hot topic proof backfill enrich failed',
          metadata: {
            marker: 'mi.we-media.hot-topic-proof-backfill', runId, slug: item.slug,
            candidateId: item.target.id, action: 'enrich', reason: 'enrich-threw',
            message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
          }
        })
      }
      if (result?.ok === true) {
        enriched += 1
        outcome = result.updated ? 'updated' : 'unchanged'
      } else {
        failed += 1
        outcome = result?.reason ?? 'enrich-unavailable'
        if (outcome !== 'not-enrichable') { /* diagnostic continues; no discard on enrich failure */ }
      }
    } else {
      let result: CandidateDiscardResult | undefined
      try {
        result = discard({
          candidateId: item.target.id,
          reason: item.reason ?? 'hot-topic-proof-unproven',
          decidedBy: 'hot-topic-proof-backfill',
          decidedByKind: 'system'
        })
      } catch (error) {
        await input.log({
          level: 'warn', message: 'Hot topic proof backfill discard failed',
          metadata: {
            marker: 'mi.we-media.hot-topic-proof-backfill', runId, slug: item.slug,
            candidateId: item.target.id, action: 'discard', reason: 'discard-threw',
            message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
          }
        })
      }
      if (result?.ok === true) {
        discarded += 1
        outcome = 'discarded'
      } else {
        failed += 1
        outcome = result?.reason ?? 'discard-unavailable'
      }
    }
    outcomes.set(item.target.id, outcome)
    await input.log({
      level: outcome === 'updated' || outcome === 'discarded' || outcome === 'unchanged' ? 'info' : 'warn',
      message: 'Hot topic proof backfill applied',
      metadata: {
        marker: 'mi.we-media.hot-topic-proof-backfill',
        ...auditEntryOf(runId, item, { outcome })
      }
    })
  }

  try {
    writeFileSync(auditPath, JSON.stringify({
      kind: 'we-media-hot-topic-proof-backfill-audit',
      runId,
      createdAt: new Date(nowMs).toISOString(),
      backupPath,
      entries: planned.map(item => auditEntryOf(runId, item, {
        ...(outcomes.get(item.target.id) === undefined ? {} : { outcome: outcomes.get(item.target.id)! })
      }))
    }, null, 2), { mode: 0o600 })
    chmodSync(auditPath, 0o600)
  } catch (error) {
    await input.log({
      level: 'warn', message: 'Hot topic proof backfill audit update failed',
      metadata: {
        marker: 'mi.we-media.hot-topic-proof-backfill', runId, reason: 'audit-update-failed',
        message: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      }
    })
  }

  return {
    processed: targets.length,
    backedUp: snapshot.candidates.length,
    enriched,
    discarded,
    skipped: planned.filter(item => item.action === 'skip').length,
    unavailable: planned.filter(item => item.action === 'leave').length,
    failed
  }
}
