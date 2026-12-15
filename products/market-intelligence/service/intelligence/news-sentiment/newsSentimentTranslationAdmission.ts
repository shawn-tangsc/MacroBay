import type { ModelDefaultsSettings } from '@platform/settings/schema/appSettings'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'

import type { NewsSentimentJudgment, NewsSentimentRecord } from '../schema/newsSentiment'
import { resolveTranslationModel } from '../application/intelligenceTranslationModel'
import { buildNewsSentimentRecord } from './newsSentimentRecordBuilder'
import { newsScoringMaterialRowsOf } from './newsSentimentMaterialRows'
import { fieldFailureCode, fitMessages, parseTitleAnswer } from './newsSentimentFieldScoring'
import { isUsableChineseTitle } from './newsTitleLanguage'
import { triggerNewsSentimentAnalysis } from './newsSentimentAutoAnalysisReader'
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
  language: 'zh-CN' | 'en-US'
  modelDefaults: ModelDefaultsSettings | null
  providerState: ProviderState | undefined
  invokeText: NewsSentimentInvokeText | undefined
  takeCall: () => boolean
  store: Pick<NewsSentimentStore, 'upsertSentiment'>
  recordNewsMaterials?: (rows: readonly import('../../../contracts/newsMaterialFields').NewsMaterialRow[]) => void
  shouldTrigger: boolean
  now: () => string
}>): Promise<NewsSentimentRecord> {
  const translation = resolveTranslationModel({
    settings: {},
    modelDefaults: input.modelDefaults,
    providers: input.providerState?.providers ?? []
  })
  const translationProvider = translation.providerId
  const translationModelId = translation.modelId
  let titleZh: string | undefined
  let titleTranslationState: NewsSentimentJudgment['titleTranslationState']
  if (input.language === 'en-US') {
    titleTranslationState = 'not-needed'
  } else if (translationProvider !== undefined && translationModelId !== undefined && input.invokeText !== undefined) {
    if (!input.takeCall()) {
      titleTranslationState = 'failed:model-budget-exhausted'
    } else {
      const built = fitMessages('title', { title: input.item.title, body: input.body, sourceName: input.item.sourceId, language: input.language }, 0)
      const result = await input.invokeText({
        taskId: `market-intelligence.news-admission:${input.item.itemId}:title`,
        providerId: translationProvider,
        modelId: translationModelId,
        messages: [...built.messages],
        timeoutMs: 30_000
      })
      if (!result.ok) {
        titleTranslationState = `failed:${fieldFailureCode(result.errorCode)}`
      } else if (!('text' in result)) {
        titleTranslationState = 'failed:model-invalid-output'
      } else {
        const parsed = parseTitleAnswer(result.text)
        if (parsed !== undefined && isUsableChineseTitle(input.item.title, parsed)) {
          titleZh = parsed
          titleTranslationState = 'done'
        } else {
          titleTranslationState = 'failed:model-invalid-output'
        }
      }
    }
  } else {
    titleTranslationState = 'failed:model-unavailable'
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
    promptVersion: 'news-admission-v1',
    bodyCaveats: [],
    caveats: [],
    now
  })
  input.store.upsertSentiment(record)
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
