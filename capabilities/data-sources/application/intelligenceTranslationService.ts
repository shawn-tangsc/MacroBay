import type { JobRuntime } from '@platform/jobs'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'

import type { IntelligenceItemRevision } from '../schema/intelligenceRecord'
import type {
  IntelligenceTranslationRecord,
  IntelligenceTranslationSettings,
  IntelligenceTranslationTargetLocale,
  SafeIntelligenceTranslationSettings,
  SafeTranslationDisplayText,
  SafeTranslationJobSummary,
  SafeTranslationModuleStatus,
  SafeTranslationStatus,
  TranslateIntelligenceItemsJobInput
} from '../schema/intelligenceTranslation'
import type { IntelligenceTranslationStorage } from '../store/intelligenceTranslationStorage'
import { buildTranslationCompactionPlan } from './intelligenceTranslationCache'
import {
  buildItemTranslationFields,
  computeTranslationSourceHash,
  createDefaultTranslationSettings,
  createSafeEvidenceExcerpt,
  createTranslationId,
  findActiveTranslationRecord,
  INTELLIGENCE_TRANSLATION_PROMPT_VERSION,
  markStaleTranslationsForSource,
  needsTranslation,
  resolveEffectiveRevision,
  resolveItemSourceLanguage,
  resolveTargetLocale,
  shouldTranslateForReason
} from './intelligenceTranslationHelpers'
import { resolveTranslationModelForRun, translationFailedRecord } from './intelligenceTranslationModelRouting'
import { createTranslationBatchTally, translationAutoOffConclusion } from './intelligenceTranslationOutcome'
import { buildTranslationSystemPrompt, buildTranslationUserPrompt, parseTranslationModelOutput } from './intelligenceTranslationPrompt'
import { enqueueTranslationBatches } from './intelligenceTranslationQueue'

/** 源目录只提供源语言声明；目录本体与产品源项机制由装配注入。 */
export type IntelligenceTranslationSourceDefinition = Readonly<{ language?: string }>

/** 翻译只读条目上的身份与语言/发布时刻子集（条目形状归 `capabilities/intelligence`，G11 不反向引用）。 */
export type IntelligenceTranslationPipelineItem = Readonly<{
  itemId: string
  sourceId: string
  title: string
  summary?: string
  language?: string
  publishedAt?: string
}>

export type IntelligenceTranslationPipelineCluster = Readonly<{
  clusterId: string
  primaryItemId: string
}>

/** 翻译服务从采集管线上需要的三组只读读口；具体管线由调用方注入。 */
export type IntelligenceTranslationPipeline = Readonly<{
  listItems: () => readonly IntelligenceTranslationPipelineItem[]
  listClusters: () => readonly IntelligenceTranslationPipelineCluster[]
  listRevisions: () => IntelligenceItemRevision[]
}>

export type IntelligenceTranslationServiceDeps = {
  /** 作业归属与模型调用 taskId 的产品身份，由产品装配注入（能力包不写产品 id 字面量）。 */
  productId: string
  storage: IntelligenceTranslationStorage
  pipeline: IntelligenceTranslationPipeline
  jobRuntime: JobRuntime
  structuredModelInvocation: StructuredModelInvocationService
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  getSourceDefinition: (sourceId: string) => IntelligenceTranslationSourceDefinition | undefined
  sanitizeText: (value?: string) => string
  /** 未显式绑定翻译模型时的可用 fallback（内容处理里配置的判定模型）；显式绑定永远优先。 */
  getFallbackTranslationModel?: () => Promise<Readonly<{ providerId?: string; modelId?: string }> | undefined>
}

export type IntelligenceTranslationService = ReturnType<typeof createIntelligenceTranslationService>

export function createIntelligenceTranslationService(deps: IntelligenceTranslationServiceDeps) {
  let lastJobSummary: string | undefined
  let lastJobAt: string | undefined

  async function readRecords(): Promise<IntelligenceTranslationRecord[]> {
    return deps.storage.readRecords()
  }

  async function writeRecords(records: IntelligenceTranslationRecord[]): Promise<void> {
    await deps.storage.writeRecords(records)
  }

  async function loadDisplayResolutionContext(): Promise<{
    settings: IntelligenceTranslationSettings
    targetLocale: IntelligenceTranslationTargetLocale
    records: IntelligenceTranslationRecord[]
    revisions: IntelligenceItemRevision[]
  }> {
    const [settings, appLanguage, records] = await Promise.all([
      deps.storage.readSettings(),
      deps.getAppLanguage(),
      readRecords()
    ])
    return {
      settings,
      targetLocale: resolveTargetLocale(settings, appLanguage),
      records,
      revisions: deps.pipeline.listRevisions()
    }
  }

  /** 保留期与字节口径都在 `intelligenceTranslationCache`：预览与真正清理读同一份。 */
  function planCompaction(records: IntelligenceTranslationRecord[], retentionMode: 'compact' | 'balanced' | 'extended') {
    return buildTranslationCompactionPlan({
      records,
      retentionMode,
      hotItemIds: new Set(deps.pipeline.listItems().map((item) => item.itemId)),
      now: Date.now()
    })
  }

  return {
    async listRecords(): Promise<IntelligenceTranslationRecord[]> {
      return readRecords()
    },

    async replaceRecords(records: IntelligenceTranslationRecord[]): Promise<void> {
      await writeRecords(records)
    },

    async getSettings(): Promise<SafeIntelligenceTranslationSettings> {
      const [settings, appLanguage] = await Promise.all([
        deps.storage.readSettings(),
        deps.getAppLanguage()
      ])
      const resolvedTargetLocale = resolveTargetLocale(settings, appLanguage)
      return {
        ...settings,
        resolvedTargetLocale
      }
    },

    async saveSettings(patch: Partial<IntelligenceTranslationSettings>): Promise<SafeIntelligenceTranslationSettings> {
      const current = await deps.storage.readSettings()
      const accepted = pickSettingsPatch(patch)
      const next: IntelligenceTranslationSettings = {
        ...current,
        ...accepted,
        updatedAt: new Date().toISOString()
      }
      await deps.storage.writeSettings(next)
      if (
        accepted.autoTranslateEnabled !== undefined ||
        accepted.targetLocale !== undefined ||
        accepted.translateTitle !== undefined ||
        accepted.translateSummary !== undefined ||
        accepted.translateEvidenceExcerpt !== undefined
      ) {
        await this.queueMissing({ reason: 'settings-change' })
      }
      return this.getSettings()
    },

    async getStatus(input?: { itemIds?: string[]; clusterIds?: string[] }): Promise<Record<string, SafeTranslationStatus>> {
      const [settings, appLanguage, records] = await Promise.all([
        deps.storage.readSettings(),
        deps.getAppLanguage(),
        readRecords()
      ])
      const targetLocale = resolveTargetLocale(settings, appLanguage)
      const itemIds = new Set(input?.itemIds ?? [])
      for (const clusterId of input?.clusterIds ?? []) {
        const cluster = deps.pipeline.listClusters().find((entry) => entry.clusterId === clusterId)
        if (cluster) itemIds.add(cluster.primaryItemId)
      }

      const statuses: Record<string, SafeTranslationStatus> = {}
      for (const item of deps.pipeline.listItems()) {
        if (itemIds.size > 0 && !itemIds.has(item.itemId)) continue
        const status = await this.resolveItemStatus(item.itemId, targetLocale, settings, records)
        statuses[item.itemId] = status
      }
      return statuses
    },

    async getModuleStatus(): Promise<SafeTranslationModuleStatus> {
      const records = await readRecords()
      const sourceByItem = new Map(deps.pipeline.listItems().map((item) => [item.itemId, item.sourceId]))
      const bySource: Record<string, { pendingCount: number; failedCount: number; translatedCount: number }> = {}
      for (const record of records) {
        const sourceId = sourceByItem.get(record.sourceId)
        if (!sourceId) continue
        const counts = bySource[sourceId] ?? { pendingCount: 0, failedCount: 0, translatedCount: 0 }
        if (record.status === 'pending') counts.pendingCount += 1
        else if (record.status === 'failed') counts.failedCount += 1
        else if (record.status === 'translated') counts.translatedCount += 1
        bySource[sourceId] = counts
      }
      return {
        pendingCount: records.filter((record) => record.status === 'pending').length,
        failedCount: records.filter((record) => record.status === 'failed').length,
        translatedCount: records.filter((record) => record.status === 'translated').length,
        lastJobAt,
        lastJobSummary,
        bySource
      }
    },

    async queueMissing(input: TranslateIntelligenceItemsJobInput): Promise<SafeTranslationJobSummary> {
      const queuedCount = await enqueueTranslationBatches({ jobRuntime: deps.jobRuntime }, input, deps.pipeline.listItems())
      lastJobAt = new Date().toISOString()
      lastJobSummary = `Queued ${queuedCount} translation work item(s).`
      return {
        queuedAt: lastJobAt,
        queuedCount,
        reason: input.reason
      }
    },

    async retryFailed(input: TranslateIntelligenceItemsJobInput): Promise<SafeTranslationJobSummary> {
      return this.queueMissing({ ...input, reason: 'retry-failed' })
    },

    async maybeEnqueueForNewItems(itemIds: string[]): Promise<void> {
      const settings = await deps.storage.readSettings()
      if (!settings.autoTranslateEnabled || itemIds.length === 0) return
      await enqueueTranslationBatches({ jobRuntime: deps.jobRuntime }, {
        itemIds,
        reason: 'new-item'
      }, deps.pipeline.listItems())
    },

    async resolveDisplayText(input: {
      itemId: string
      textMode?: 'translated' | 'original'
    }): Promise<SafeTranslationDisplayText | undefined> {
      const item = deps.pipeline.listItems().find((entry) => entry.itemId === input.itemId)
      if (!item) return undefined
      const context = await loadDisplayResolutionContext()
      return resolveDisplayTextForItem(item, input.textMode, context, deps.getSourceDefinition, deps.sanitizeText)
    },

    async resolveDisplayTexts(input: {
      itemIds: string[]
      textMode?: 'translated' | 'original'
    }): Promise<Record<string, SafeTranslationDisplayText | undefined>> {
      const itemIds = [...new Set(input.itemIds)]
      if (itemIds.length === 0) return {}

      const itemsById = new Map(deps.pipeline.listItems().map((item) => [item.itemId, item]))
      const context = await loadDisplayResolutionContext()
      const resolvedEntries = itemIds.map((itemId) => {
        const item = itemsById.get(itemId)
        return [
          itemId,
          item ? resolveDisplayTextForItem(item, input.textMode, context, deps.getSourceDefinition, deps.sanitizeText) : undefined
        ] as const
      })
      return Object.fromEntries(resolvedEntries)
    },

    async resolveItemStatus(
      itemId: string,
      targetLocale: IntelligenceTranslationTargetLocale,
      settings: IntelligenceTranslationSettings,
      records: IntelligenceTranslationRecord[]
    ): Promise<SafeTranslationStatus> {
      const item = deps.pipeline.listItems().find((entry) => entry.itemId === itemId)
      if (!item) {
        return {
          sourceType: 'item',
          sourceId: itemId,
          targetLocale,
          status: 'pending'
        }
      }

      const definition = deps.getSourceDefinition(item.sourceId)
      const sourceLanguage = resolveItemSourceLanguage(item, definition?.language)
      if (!needsTranslation(sourceLanguage, targetLocale)) {
        return {
          sourceType: 'item',
          sourceId: itemId,
          targetLocale,
          status: 'not-required'
        }
      }

      const revision = resolveEffectiveRevision(item, deps.pipeline.listRevisions())
      const fields = buildItemTranslationFields(item, revision, settings)
      const sourceHash = computeTranslationSourceHash(fields)
      const active = findActiveTranslationRecord(records, {
        sourceType: 'item',
        sourceId: itemId,
        sourceHash,
        targetLocale
      })

      return {
        sourceType: 'item',
        sourceId: itemId,
        targetLocale,
        status: active?.status ?? 'pending',
        translatedAt: active?.translatedAt,
        errorCode: active?.errorCode
      }
    },

    /**
     * 跑一批翻译。返回值里除了旧的两个计数，还有**这一批的结论**（四计数 + 原因码）：
     * 运行记录要的是「多少条、成几条、跳过几条、为什么失败」，这些只能在跑完之后算，
     * 所以由这里给出、由 handler 写进 `ctx.result`。算不出结论的批不给 `counts`——
     * 补一个 0/0/0/0 会让没量过的批混进成功率。
     */
    async translateItems(input: TranslateIntelligenceItemsJobInput): Promise<{
      processed: number
      failed: number
      counts?: { total: number; succeeded: number; failed: number; skipped: number }
      reasonCode?: string
      /** 失败按原因拆开的条数；没有失败时不出现。 */
      reasons?: Readonly<Record<string, number>>
    }> {
      const [settings, appLanguage] = await Promise.all([
        deps.storage.readSettings(),
        deps.getAppLanguage()
      ])
      // 自动翻译关闭时，pipeline 仍会把 new-item 入队；在这里停住，而不是让每个新条目都调用模型。
      if (!shouldTranslateForReason(settings, input.reason)) {
        // 条数是「跳过」，不是「成功 0 条」：读者点开这一行要看到为什么一条都没翻。
        const conclusion = translationAutoOffConclusion(input.itemIds?.length ?? 0)
        return { processed: 0, failed: 0, ...(conclusion ?? {}) }
      }
      // 解析顺序：翻译设置显式绑定 → 内容处理已配置模型 → 平台既有供应商 fallback。
      const model = await resolveTranslationModelForRun(settings, deps.getFallbackTranslationModel)
      const targetLocale = input.targetLocale ?? resolveTargetLocale(settings, appLanguage)
      let records = await readRecords()
      const candidates = selectTranslationCandidates(deps.pipeline, input, settings, targetLocale, records, deps.getSourceDefinition, deps.sanitizeText)
      let processed = 0
      let failed = 0
      const tally = createTranslationBatchTally()

      for (const candidate of candidates) {
        if (candidate.kind === 'skip-not-required') {
          records = upsertRecord(records, {
            translationId: createTranslationId(),
            sourceType: 'item',
            sourceId: candidate.itemId,
            sourceHash: candidate.sourceHash,
            sourceLanguage: candidate.sourceLanguage,
            targetLocale,
            status: 'not-required',
            promptVersion: INTELLIGENCE_TRANSLATION_PROMPT_VERSION
          })
          processed += 1
          tally.recordSkipped()
          continue
        }

        if (candidate.kind === 'reuse') {
          processed += 1
          tally.recordSkipped()
          continue
        }

        records = markStaleTranslationsForSource(records, {
          sourceType: 'item',
          sourceId: candidate.itemId,
          targetLocale,
          nextSourceHash: candidate.sourceHash
        })

        const pendingRecord: IntelligenceTranslationRecord = {
          translationId: createTranslationId(),
          sourceType: 'item',
          sourceId: candidate.itemId,
          sourceHash: candidate.sourceHash,
          sourceLanguage: candidate.sourceLanguage,
          targetLocale,
          status: 'pending',
          promptVersion: INTELLIGENCE_TRANSLATION_PROMPT_VERSION
        }
        records = upsertRecord(records, pendingRecord)
        await writeRecords(records)

        const modelResult = await deps.structuredModelInvocation.invoke({
          taskId: `${deps.productId}.translation:${candidate.itemId}`,
          providerId: model.providerId,
          modelId: model.modelId,
          messages: [
            { role: 'system', content: buildTranslationSystemPrompt() },
            {
              role: 'user',
              content: buildTranslationUserPrompt({
                sourceLanguage: candidate.sourceLanguage,
                title: candidate.title,
                summary: createSafeEvidenceExcerpt(candidate.summary),
                body: createSafeEvidenceExcerpt(candidate.body)
              })
            }
          ],
          parse: parseTranslationModelOutput
        })

        if (!modelResult.ok) {
          failed += 1
          tally.recordFailure(modelResult.errorCode)
          records = upsertRecord(records, translationFailedRecord(pendingRecord, modelResult, model, candidate.itemId))
          await writeRecords(records)
          continue
        }

        records = upsertRecord(records, {
          ...pendingRecord,
          status: 'translated',
          providerId: modelResult.providerId,
          modelId: modelResult.modelId,
          titleTranslated: modelResult.output.title,
          summaryTranslated: modelResult.output.summary,
          translatedAt: new Date().toISOString()
        })
        processed += 1
        tally.recordSuccess()
      }

      await writeRecords(records)
      return { processed, failed, ...tally.settle() }
    },

    async compactDerivedRecords(input: { retentionMode: 'compact' | 'balanced' | 'extended' }) {
      const records = await readRecords()
      const { next, removedCount } = planCompaction(records, input.retentionMode)
      await writeRecords(next)
      return { removedCount }
    },

    async previewCompaction(input: { retentionMode: 'compact' | 'balanced' | 'extended' }) {
      const records = await readRecords()
      return planCompaction(records, input.retentionMode)
    }
  }
}


function resolveDisplayTextForItem(
  item: IntelligenceTranslationPipelineItem,
  textMode: 'translated' | 'original' | undefined,
  context: {
    settings: IntelligenceTranslationSettings
    targetLocale: IntelligenceTranslationTargetLocale
    records: IntelligenceTranslationRecord[]
    revisions: IntelligenceItemRevision[]
  },
  getSourceDefinition: (sourceId: string) => IntelligenceTranslationSourceDefinition | undefined,
  sanitizeText: (value?: string) => string,
  body?: string
): SafeTranslationDisplayText {
  const definition = getSourceDefinition(item.sourceId)
  const sourceLanguage = resolveItemSourceLanguage(item, definition?.language)
  const revision = resolveEffectiveRevision(item, context.revisions)
  const fields = buildItemTranslationFields(item, revision, context.settings)
  const sourceHash = computeTranslationSourceHash(fields)
  const originalTitle = sanitizeText(revision?.title ?? item.title)
  const originalSummary = sanitizeText(revision?.summary ?? item.summary)

  if (!needsTranslation(sourceLanguage, context.targetLocale)) {
    return {
      title: originalTitle,
      summary: originalSummary,
      originalTitle,
      originalSummary,
      status: 'not-required'
    }
  }

  const active = findActiveTranslationRecord(context.records, {
    sourceType: 'item',
    sourceId: item.itemId,
    sourceHash,
    targetLocale: context.targetLocale
  })

  const useTranslated = textMode !== 'original'
  const translatedTitle = active?.titleTranslated
  const translatedSummary = active?.summaryTranslated
  const translatedBody = active?.bodyTranslated

  const usingTranslated = useTranslated && active?.status === 'translated' && translatedTitle !== undefined
  return {
    title: usingTranslated ? translatedTitle! : originalTitle,
    // 有译文就把译文语言一起交出去：调用方按"等于本期语言才用"判断，既不串语言，也不丢同语言译文。
    ...(usingTranslated ? { titleLocale: context.targetLocale } : {}),
    summary: useTranslated && active?.status === 'translated' && translatedSummary ? translatedSummary : originalSummary,
    body: useTranslated && active?.status === 'translated' && translatedBody ? translatedBody : body,
    originalBody: body,
    originalTitle,
    originalSummary,
    status: active?.status ?? 'pending',
    translatedAt: active?.translatedAt,
    errorCode: active?.errorCode
  }
}

function upsertRecord(
  records: IntelligenceTranslationRecord[],
  record: IntelligenceTranslationRecord
): IntelligenceTranslationRecord[] {
  const index = records.findIndex(
    (entry) =>
      entry.sourceType === record.sourceType &&
      entry.sourceId === record.sourceId &&
      entry.sourceHash === record.sourceHash &&
      entry.targetLocale === record.targetLocale &&
      entry.status !== 'stale'
  )
  if (index === -1) return [...records, record]
  const next = [...records]
  next[index] = record
  return next
}

type TranslationCandidate =
  | {
      kind: 'translate'
      itemId: string
      sourceHash: string
      sourceLanguage: string
      title: string
      summary?: string
      body?: string
    }
  | { kind: 'reuse'; itemId: string; sourceHash: string; sourceLanguage: string }
  | { kind: 'skip-not-required'; itemId: string; sourceHash: string; sourceLanguage: string }

function selectTranslationCandidates(
  pipeline: IntelligenceTranslationPipeline,
  input: TranslateIntelligenceItemsJobInput,
  settings: IntelligenceTranslationSettings,
  targetLocale: IntelligenceTranslationTargetLocale,
  records: IntelligenceTranslationRecord[],
  getSourceDefinition: (sourceId: string) => IntelligenceTranslationSourceDefinition | undefined,
  sanitizeText: (value?: string) => string,
  getBodyText?: (itemId: string) => string | undefined
): TranslationCandidate[] {
  const itemIds = resolveRequestedItemIds(pipeline, input, records)
  const candidates: TranslationCandidate[] = []

  for (const itemId of itemIds) {
    const item = pipeline.listItems().find((entry) => entry.itemId === itemId)
    if (!item) continue

    const definition = getSourceDefinition(item.sourceId)
    const sourceLanguage = resolveItemSourceLanguage(item, definition?.language)
    const revision = resolveEffectiveRevision(item, pipeline.listRevisions())
    const fields = buildItemTranslationFields(item, revision, settings)
    const sourceHash = computeTranslationSourceHash(fields)

    if (!needsTranslation(sourceLanguage, targetLocale)) {
      candidates.push({ kind: 'skip-not-required', itemId, sourceHash, sourceLanguage })
      continue
    }

    const active = findActiveTranslationRecord(records, {
      sourceType: 'item',
      sourceId: itemId,
      sourceHash,
      targetLocale
    })

    if (input.reason === 'retry-failed') {
      if (input.translationIds?.length && active && !input.translationIds.includes(active.translationId)) {
        continue
      }
      if (active?.status === 'translated') {
        candidates.push({ kind: 'reuse', itemId, sourceHash, sourceLanguage })
        continue
      }
    } else if (active?.status === 'translated') {
      candidates.push({ kind: 'reuse', itemId, sourceHash, sourceLanguage })
      continue
    }

    candidates.push({
      kind: 'translate',
      itemId,
      sourceHash,
      sourceLanguage,
      title: sanitizeText(revision?.title ?? item.title),
      summary: sanitizeText(revision?.summary ?? item.summary),
    })
  }

  return candidates
}

function resolveRequestedItemIds(
  pipeline: IntelligenceTranslationPipeline,
  input: TranslateIntelligenceItemsJobInput,
  records: IntelligenceTranslationRecord[] = []
): string[] {
  if (input.translationIds?.length) {
    const ids = new Set<string>()
    for (const translationId of input.translationIds) {
      const record = records.find((entry) => entry.translationId === translationId)
      if (record?.sourceType === 'item') ids.add(record.sourceId)
    }
    return [...ids]
  }

  const ids = new Set<string>(input.itemIds ?? [])
  for (const clusterId of input.clusterIds ?? []) {
    const cluster = pipeline.listClusters().find((entry) => entry.clusterId === clusterId)
    if (cluster) ids.add(cluster.primaryItemId)
  }

  if (ids.size === 0) {
    const rangeMs = input.filters?.timeRange === '24h'
      ? 24 * 60 * 60 * 1000
      : input.filters?.timeRange === '7d'
        ? 7 * 24 * 60 * 60 * 1000
        : input.filters?.timeRange === '30d'
          ? 30 * 24 * 60 * 60 * 1000
          : undefined
    const cutoff = rangeMs === undefined ? undefined : Date.now() - rangeMs
    // A provider page queues its own sources, not the whole catalogue: without this the button read
    // "translate the current selection" while sending everything published in the window.
    const sourceIds = new Set((input.filters?.sourceIds ?? []).filter((id) => typeof id === 'string' && id))
    return pipeline.listItems()
      .filter((item) => cutoff === undefined || Date.parse(item.publishedAt ?? '') >= cutoff)
      .filter((item) => sourceIds.size === 0 || sourceIds.has(item.sourceId))
      .sort((left, right) => (right.publishedAt ?? '').localeCompare(left.publishedAt ?? ''))
      .slice(0, input.filters?.limit ?? 50)
      .map((item) => item.itemId)
  }

  return [...ids]
}

/**
 * IPC patch 只接受用户可写字段：`updatedAt` 由服务写入，
 * 任何未知键都不能落进翻译设置文件。
 */
function pickSettingsPatch(
  patch: Partial<IntelligenceTranslationSettings>
): Partial<IntelligenceTranslationSettings> {
  const next: Partial<IntelligenceTranslationSettings> = {}
  if (typeof patch.autoTranslateEnabled === 'boolean') next.autoTranslateEnabled = patch.autoTranslateEnabled
  if (patch.targetLocale === 'follow-app' || patch.targetLocale === 'zh-CN' || patch.targetLocale === 'en-US') {
    next.targetLocale = patch.targetLocale
  }
  if ('providerId' in patch) next.providerId = normalizeModelPart(patch.providerId)
  if ('modelId' in patch) next.modelId = normalizeModelPart(patch.modelId)
  if (typeof patch.translateTitle === 'boolean') next.translateTitle = patch.translateTitle
  if (typeof patch.translateSummary === 'boolean') next.translateSummary = patch.translateSummary
  if (typeof patch.translateEvidenceExcerpt === 'boolean') {
    next.translateEvidenceExcerpt = patch.translateEvidenceExcerpt
  }
  return next
}

function normalizeModelPart(value: string | undefined): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

export { createDefaultTranslationSettings }
