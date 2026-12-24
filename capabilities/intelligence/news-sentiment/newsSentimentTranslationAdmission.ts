import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'

import { NEWS_SENTIMENT_ADMISSION_PROMPT_VERSION, type NewsSentimentJudgment, type NewsSentimentRecord } from '../schema/newsSentiment'
import { resolveTranslationModel } from '@capabilities/data-sources'
import { buildNewsSentimentRecord } from './newsSentimentRecordBuilder'
import { newsScoringMaterialRowsOf } from './newsSentimentMaterialRows'
import { fieldFailureCode, fitMessages, parseTitleAnswer } from './newsSentimentFieldScoring'
import { logNewsSentimentScoring } from './newsSentimentScoringLog'
import { isUsableChineseTitle } from './newsTitleLanguage'
import { triggerNewsSentimentAnalysis } from './newsSentimentAutoAnalysisReader'
import { newsSentimentDedupeKey } from './newsSentimentTriggerPolicy'
import type { NewsSentimentInvokeText } from './newsSentimentItemJudge'
import type { NewsSentimentStore } from './newsSentimentStore'

/**
 * 本地只做翻译（2026-12-16）：新闻准入不再由本地判定模型判断任何字段。
 *
 * 本地只调用一次标题翻译（平台默认翻译模型）；其余字段留空，写一条准入记录并触发申猴。
 * 量级权重评分与其余判断从申猴第一问开始做。翻译模型不可用/失败也照样准入——
 * 翻译失败不能挡新闻进入申猴。
 */
export async function admitNewsItemByTranslation(input: Readonly<{
  item: Readonly<{ itemId: string; sourceId: string; publishedAt: string; title: string; sourceTrust?: string }>
  body: string
  /** 任务 id 前缀（`${前缀}:${itemId}:title`），能力包不持产品 id，由注册方拼好传入。 */
  taskIdPrefix: string
  language: 'zh-CN' | 'en-US'
  /**
   * 读者在内容处理里配置的判定模型：标题翻译显式沿用同一 provider/model；
   * 未配置时不传，保持平台既有 fallback（2026-12-25：空 settings 回退会把翻译
   * 交给第一个就绪供应商，标题因此从 12-17 起全部没翻译）。
   */
  translationModel?: Readonly<{ providerId: string; modelId: string }>
  providerState: ProviderState | undefined
  invokeText: NewsSentimentInvokeText | undefined
  takeCall: () => boolean
  store: Pick<NewsSentimentStore, 'upsertSentiment' | 'recordAdmissionDispatch'>
  recordNewsMaterials?: (rows: readonly import('../schema/newsSentiment').NewsMaterialRow[]) => void
  shouldTrigger: boolean
  now: () => string
}>): Promise<NewsSentimentRecord> {
  const fallbackTranslation = resolveTranslationModel({ settings: {} })
  const translationProvider = input.translationModel?.providerId ?? fallbackTranslation.providerId
  const translationModelId = input.translationModel?.modelId ?? fallbackTranslation.modelId
  let titleZh: string | undefined
  let titleTranslationState: NewsSentimentJudgment['titleTranslationState']
  if (input.language === 'en-US') {
    titleTranslationState = 'not-needed'
  } else if (input.invokeText !== undefined) {
    if (!input.takeCall()) {
      titleTranslationState = 'failed:model-budget-exhausted'
      logNewsSentimentScoring({
        marker: 'mi.news-sentiment.title-translation.failed',
        itemId: input.item.itemId,
        providerId: translationProvider,
        modelId: translationModelId,
        fieldFailureCode: 'model-budget-exhausted'
      })
    } else {
      const built = fitMessages('title', { title: input.item.title, body: input.body, sourceName: input.item.sourceId, language: input.language }, 0)
      const result = await input.invokeText({
        taskId: `${input.taskIdPrefix}:${input.item.itemId}:title`,
        ...(translationProvider === undefined ? {} : { providerId: translationProvider }),
        ...(translationModelId === undefined ? {} : { modelId: translationModelId }),
        messages: [...built.messages],
        timeoutMs: 30_000
      })
      if (!result.ok) {
        const failureCode = fieldFailureCode(result.errorCode)
        titleTranslationState = `failed:${failureCode}`
        logNewsSentimentScoring({
          marker: 'mi.news-sentiment.title-translation.failed',
          itemId: input.item.itemId,
          providerId: result.trace.providerId ?? translationProvider,
          modelId: result.trace.modelId ?? translationModelId,
          fieldFailureCode: failureCode,
          errorCode: result.errorCode,
          ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus })
        })
      } else if (!('text' in result)) {
        titleTranslationState = 'failed:model-invalid-output'
        logNewsSentimentScoring({
          marker: 'mi.news-sentiment.title-translation.failed',
          itemId: input.item.itemId,
          providerId: result.trace.providerId ?? translationProvider,
          modelId: result.trace.modelId ?? translationModelId,
          fieldFailureCode: 'model-invalid-output'
        })
      } else {
        const parsed = parseTitleAnswer(result.text)
        if (parsed !== undefined && isUsableChineseTitle(input.item.title, parsed)) {
          titleZh = parsed
          titleTranslationState = 'done'
          logNewsSentimentScoring({
            marker: 'mi.news-sentiment.title-translation.done',
            itemId: input.item.itemId,
            providerId: result.providerId,
            modelId: result.modelId
          })
        } else {
          titleTranslationState = 'failed:model-invalid-output'
          logNewsSentimentScoring({
            marker: 'mi.news-sentiment.title-translation.failed',
            itemId: input.item.itemId,
            providerId: result.providerId,
            modelId: result.modelId,
            fieldFailureCode: 'model-invalid-output'
          })
        }
      }
    }
  } else {
    titleTranslationState = 'failed:model-unavailable'
    logNewsSentimentScoring({
      marker: 'mi.news-sentiment.title-translation.failed',
      itemId: input.item.itemId,
      providerId: translationProvider,
      modelId: translationModelId,
      fieldFailureCode: 'model-unavailable'
    })
  }
  const judgment: NewsSentimentJudgment = {
    polarity: 'neutral',
    symbols: [],
    reasonCode: 'other',
    entities: [],
    eventKind: 'other',
    caveats: [],
    ...(titleZh === undefined ? {} : { titleZh }),
    ...(titleTranslationState === undefined ? {} : { titleTranslationState })
  }
  const now = input.now()
  const record = buildNewsSentimentRecord({
    item: {
      itemId: input.item.itemId,
      sourceId: input.item.sourceId,
      publishedAt: input.item.publishedAt,
      title: input.item.title,
      ...(input.item.sourceTrust === undefined ? {} : { sourceTrust: input.item.sourceTrust })
    },
    judgment,
    scoredLanguage: input.language,
    entities: [],
    eventKind: 'other',
    ...(translationProvider !== undefined && translationModelId !== undefined
      ? { modelRef: `${translationProvider}:${translationModelId}` }
      : {}),
    promptVersion: NEWS_SENTIMENT_ADMISSION_PROMPT_VERSION,
    bodyCaveats: [],
    caveats: [],
    now
  })
  input.store.upsertSentiment(record)
  // 准入→分析的内部 dispatch 账本：写占位行后立即落 pending（succeeded/terminal 不改回 pending）。
  input.store.recordAdmissionDispatch({
    itemId: record.itemId,
    dedupeKey: newsSentimentDedupeKey(record) ?? `item:${record.itemId}`,
    publishedAt: record.publishedAt,
    admittedAt: now
  })
  if (input.recordNewsMaterials !== undefined) {
    try {
      input.recordNewsMaterials(newsScoringMaterialRowsOf(record, now))
    } catch (error) {
      console.warn(JSON.stringify({
        marker: 'mi.news-sentiment.material-write-failed',
        itemId: record.itemId,
        reason: error instanceof Error ? error.message : String(error)
      }))
    }
  }
  if (input.shouldTrigger) {
    try {
      await triggerNewsSentimentAnalysis(record)
    } catch (error) {
      console.warn(JSON.stringify({
        marker: 'MI_ANALYSIS_NEWS_EVENT_ENQUEUE_FAILED', itemId: record.itemId,
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
      }))
    }
  }
  return record
}
