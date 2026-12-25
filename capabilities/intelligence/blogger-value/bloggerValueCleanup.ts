import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { monkeyHandoffEventKeyOf } from '../contracts/monkeyHandoff'
import type { MonkeyPostValueRecord } from '../store/monkeyPostValueStore'
import { bloggerRawPostOf } from '../x-bloggers/bloggerRawPost'
import { writeBloggerValueBackup, type BloggerValueBackup } from './bloggerValueBackup'
import type { BloggerValueCleanupDeps, BloggerValueCleanupResult } from './bloggerValueTypes'

/**
 * `drop` 帖的清理（r55 §十二 / 技术设计 §4.3–§4.4）：备份 → raw+payload → pipeline 派生 →
 * lead 判定 → handoff lead → 置 done。每步按 key 幂等；任一步失败保持 pending，下一轮从失败处续跑
 * （不再问模型）。`rescan` 用于对保留期内的 done drop 做幂等复扫（兜住在飞归一化晚写出的 item）：
 * 命中 0 不写审计、不改状态，命中才删并记审计。
 */
export async function cleanupBloggerValueDrop(
  deps: BloggerValueCleanupDeps,
  verdict: MonkeyPostValueRecord,
  options: Readonly<{ batchId: string; rescan?: boolean }>
): Promise<BloggerValueCleanupResult> {
  if (verdict.verdict !== 'drop') return { state: 'done', removed: false }
  const rescan = options.rescan === true
  const now = deps.now()
  const postKey = verdict.postKey
  const eventKey = monkeyHandoffEventKeyOf(postKey)
  // drop 帖被重新采集会得到新的 rawRecordId：按帖子身份现查当前 raw，旧 id 只作兜底。
  const currentRaw = deps.findCurrentRawRecord(verdict.postId)
  const rawRecord = currentRaw ?? (verdict.rawRecordId === undefined ? undefined : deps.readRawRecord(verdict.rawRecordId))
  const targetRawRecordId = currentRaw?.rawRecordId ?? verdict.rawRecordId
  const rawPost = rawRecord === undefined ? undefined : bloggerRawPostOf(rawRecord, deps.readPayloadBody)
  const leadJudgment = deps.leadJudgmentStore?.get(postKey)
  const handoff = deps.handoffStore?.getByEventKey(eventKey)
  const handoffLead = handoff?.handoffKind === 'lead' ? handoff : undefined
  const metricsStore = deps.metricsStore
  const latestMetrics = metricsStore === undefined
    ? undefined
    : metricsStore.latestByPostKeys([postKey]).get(postKey)
  const metricSamples = metricsStore === undefined
    ? []
    : metricsStore.samplesForPost(postKey, { limit: 200 })
  let removed = false
  try {
    if (currentRaw !== undefined && currentRaw.rawRecordId !== verdict.rawRecordId) {
      // 判定行对齐到当前 raw（重新采集后的新 id）；即使随后删除失败，下轮也按当前 id 续跑。
      deps.valueStore.setRawRecordId(postKey, currentRaw.rawRecordId, now)
    }
    if (!rescan) {
      const existingBackup = verdict.backupRef === undefined ? undefined : join(deps.dataDir, verdict.backupRef)
      if (existingBackup === undefined || !existsSync(existingBackup)) {
        let payloadBody: string | undefined
        if (rawRecord !== undefined) {
          const read = deps.readPayloadBody(rawRecord)
          if (read.state === 'inline' || read.state === 'file') payloadBody = read.body
        }
        const backup: BloggerValueBackup = {
          version: 1,
          batchId: options.batchId,
          postId: verdict.postId,
          postKey,
          ...(rawPost?.handle === undefined ? {} : { handle: rawPost.handle }),
          ...(rawPost?.url === undefined ? {} : { url: rawPost.url }),
          verdict: 'drop',
          contentSig: verdict.contentSig,
          judgedAt: verdict.judgedAt,
          ...(rawRecord === undefined ? {} : { rawRecord }),
          ...(payloadBody === undefined ? {} : { payloadBody }),
          ...(leadJudgment === undefined ? {} : { leadJudgment }),
          ...(handoffLead === undefined ? {} : { handoffLead }),
          ...(metricSamples.length === 0 ? {} : { metricSamples }),
          ...(latestMetrics === undefined ? {} : { latestMetrics }),
          audit: deps.valueStore.listAudit({ postKey }),
          backedUpAt: now
        }
        let written: Readonly<{ ref: string; path: string }>
        try {
          written = writeBloggerValueBackup({
            dataDir: deps.dataDir,
            batchId: options.batchId,
            postId: verdict.postId,
            backup
          })
        } catch {
          deps.log?.('warn', 'Blogger value cleanup backup failed', {
            marker: 'mi.blogger-value', postKey, state: 'pending', reason: 'backup-write-failed'
          })
          return { state: 'pending', reason: 'backup-write-failed' }
        }
        deps.valueStore.setBackupRef(postKey, written.ref, now)
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'backup-written',
          detail: { backupRef: written.ref, batchId: options.batchId },
          batchId: options.batchId
        })
      }
    }

    if (targetRawRecordId !== undefined) {
      if (deps.rawRemoval.deleteRawRecordsByIds === undefined) {
        return { state: 'pending', reason: 'raw-removal-api-unavailable' }
      }
      const rawResult = deps.rawRemoval.deleteRawRecordsByIds([targetRawRecordId], { allowRecordDecrease: 'explicit-delete' })
      const removedRaw = rawResult.deletedIds.length > 0 || rawResult.deletedPayloadFiles > 0
      if (!rescan || removedRaw) {
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'raw-deleted',
          detail: {
            rawRecordId: targetRawRecordId,
            deletedIds: rawResult.deletedIds,
            skippedIds: rawResult.skippedIds
          },
          batchId: options.batchId
        })
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'payload-deleted',
          detail: { deletedPayloadFiles: rawResult.deletedPayloadFiles },
          batchId: options.batchId
        })
      }
      if (removedRaw) removed = true

      if (deps.derivedPurge.purgeDerivedForRawRecords === undefined) {
        return { state: 'pending', reason: 'derived-purge-api-unavailable' }
      }
      const derived = await deps.derivedPurge.purgeDerivedForRawRecords([targetRawRecordId])
      const removedDerived = derived.removedItemIds.length + derived.removedRevisions + derived.removedAssessments
        + derived.removedImpacts + derived.removedSignals > 0
      if (!rescan || removedDerived) {
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'pipeline-derived-deleted',
          detail: derived,
          batchId: options.batchId
        })
      }
      if (removedDerived) removed = true
    }

    if (deps.leadJudgmentStore === undefined) {
      if (!rescan) return { state: 'pending', reason: 'lead-judgment-store-unavailable' }
    } else {
      const deleted = deps.leadJudgmentStore.deleteByKey(postKey)
      if (!rescan || deleted !== undefined) {
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'lead-judgment-deleted',
          detail: { found: deleted !== undefined },
          batchId: options.batchId
        })
      }
      if (deleted !== undefined) removed = true
    }

    if (deps.handoffStore === undefined) {
      if (!rescan) return { state: 'pending', reason: 'handoff-store-unavailable' }
    } else {
      const deleted = deps.handoffStore.deleteLeadByEventKey(eventKey)
      if (!rescan || deleted !== undefined) {
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'handoff-lead-deleted',
          detail: { found: deleted !== undefined },
          batchId: options.batchId
        })
      }
      if (deleted !== undefined) removed = true
    }

    if (metricsStore !== undefined) {
      const deletedMetrics = metricsStore.deletePostMetrics(postKey)
      if (!rescan || deletedMetrics.samples + deletedMetrics.latest > 0) {
        deps.valueStore.appendAudit({
          at: now,
          postKey,
          action: 'metrics-deleted',
          detail: { samples: deletedMetrics.samples, latest: deletedMetrics.latest },
          batchId: options.batchId
        })
      }
      if (deletedMetrics.samples + deletedMetrics.latest > 0) removed = true
    }

    if (!rescan) {
      deps.valueStore.setCleanupState(postKey, 'done', now)
      deps.valueStore.appendAudit({
        at: now,
        postKey,
        action: 'cleanup-completed',
        detail: {
          batchId: options.batchId,
          removed,
          metricsSamples: metricSamples.length,
          metricsLatest: latestMetrics === undefined ? 0 : 1,
          executor: 'intelligence.blogger-value-gate'
        },
        batchId: options.batchId
      })
    }
    return { state: 'done', removed }
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 160) : 'Error'
    deps.log?.('warn', 'Blogger value cleanup failed', {
      marker: 'mi.blogger-value', postKey, state: 'pending', reason
    })
    return { state: 'pending', reason }
  }
}
