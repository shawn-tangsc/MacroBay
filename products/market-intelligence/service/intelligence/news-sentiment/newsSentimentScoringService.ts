import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { ModelDefaultsSettings } from '@platform/settings/schema/appSettings'

import type { IntelligencePipeline } from '../application/intelligencePipeline'
import { triggerNewsSentimentAnalysis } from './newsSentimentAutoAnalysisReader'
import {
  NEWS_SENTIMENT_CAVEATS,
  NEWS_SENTIMENT_SOURCE_IDS,
  OKX_SENTIMENT_ANN_TYPES,
  type NewsSentimentJudgment,
  type NewsSentimentRecord
} from '../schema/newsSentiment'
import {
  NEWS_SENTIMENT_FIELD_PROMPT_VERSION,
  createNewsSentimentItemJudge,
  type NewsSentimentInvoke,
  type NewsSentimentInvokeText
} from './newsSentimentItemJudge'
import { logNewsSentimentScoring, logNewsSentimentScoringRound } from './newsSentimentScoringLog'
import { isUsableChineseTitle } from './newsTitleLanguage'
import { isAdmittedNewsItem } from './newsSentimentAdmission'
import { storyKeyOf } from './newsSentimentStoryKey'
import { createNewsStoryPeerReader } from './newsStoryPeerReader'
import { createNewsSentimentAlertOutlet } from './newsSentimentAlertOutlet'
import type { NewsSentimentAlertDeliverResult } from './newsSentimentAlertOutlet'
import { buildSentimentAlertRequest } from './newsSentimentAlertRequest'
import { createNewsPushThresholdStore } from './newsPushThresholdStore'
import { createNewsPushLedgerStore } from './newsPushLedgerStore'
import { isNewsArrivalWorthNotifying, notifyNewsArrival } from './newsArrivalNotice'

export { newsPushLedgerPolicy } from './newsPushLedgerStore'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'
import { resolveNewsSentimentModel } from './newsSentimentSettings'
import type { NewsSentimentTierThreshold } from '../../../contracts/newsSentimentTiers'
import type { NewsSentimentSettingsStore } from './newsSentimentSettingsStore'
import type { NewsSentimentStore } from './newsSentimentStore'

export { NEWS_SENTIMENT_FIELD_PROMPT_VERSION } from './newsSentimentItemJudge'
export type { NewsSentimentInvoke, NewsSentimentInvokeText } from './newsSentimentItemJudge'

export type NewsSentimentScoringResult = Readonly<{
  processed: number
  model: number
  /** 保留给旧调用方，**恒 0**（规则引擎 2026-12-07 退役，评分只认模型）。 */
  rules: number
  skipped: number
  failed: number
  /**
   * 这一轮**没有判出来**的条数：模型没给出答案（没有规则兜底）。它们**不写判定行**，
   * 下一轮会被重新捡起。写进运行日志，读者与排查都看得到「有几条没判」。
   */
  unjudged: number
  /** 未评分原因计数（`model-unavailable` / `model-invalid-output` / `model-budget-exhausted` / `model-degraded` / `model-off`）。 */
  unscored: Readonly<Record<string, number>>
  /** Model calls spent by this run, retries included — the same allowance the pass is capped by. */
  modelCalls: number
  /**
   * 本轮写下的判定里，够格单独触发一次市场分析的条目（方向明确、有标的、强度过门槛）。
   *
   * 分析触发不能靠采集那一刻的那条事件：判定是这一步才写的（事故样本里分组比判定早 8 秒），
   * 那时候还没有任何东西能说明这条新闻重不重要。所以清单从这里交出去，由调用方补一次触发。
   */
}>

/** 154 §7.1：连续 3 条没拿到模型判断，本轮余下条目不再调用模型。 */
const CONSECUTIVE_FAILURES_BEFORE_FALLBACK = 3

/**
 * 一条新闻 → 一条可复核的判断。模型可用时用模型，否则用规则；结果按版本落库，
 * 同一引擎版本不重复评分（设计 154 §7）。
 */
export function createNewsSentimentScoringService(deps: {
  pipeline: Pick<IntelligencePipeline, 'listItems'>
  store: Pick<NewsSentimentStore, 'getLatestSentiment' | 'getDocument' | 'upsertSentiment' | 'listLatestSentiment'>
  settingsStore: Pick<NewsSentimentSettingsStore, 'getSettings'>
  getProviderState?: () => Promise<ProviderState>
  getModelDefaults?: () => Promise<ModelDefaultsSettings>
  invoke: NewsSentimentInvoke
  /** 纯文本调用口：**有它就换四问字段流**，没有就留在旧 JSON 分支（切换当天要能回退）。 */
  invokeText?: NewsSentimentInvokeText
  /** 语言唯一来源：通用设置的界面语言（`getAppLanguage()`）。缺省按中文界面。 */
  getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>
  now: () => string
  maxPerRun?: number
  /**
   * 平台的通知提交入口（尺寸一致的两条出口共用它）：阈值推送与「新抓到的舆情」桌面提醒。
   * 给了它，每条判断落库之后各自过自己的闸；没给就一条都不推（默认关）。
   *
   * 它**不影响评分**：通知那边抖一下不该让这一轮评分算失败，所以异常在出口里吞掉。
   */
  notificationDelivery?: {
    ledgerPath: string
    submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
    /** 读者设的强度门槛存在这个文件里（与账本同目录）；缺省「中」。 */
    thresholdFilePath?: string
    /** 读者时区（设置里那个）：桌面通知正文里的时刻按它写。 */
    timeZone?: () => string
  }
}) {
  /**
   * 判定点。`eventTypeId` 必须出现在 `submit(...)` 的实参里：生产者门禁认的是「提交那一刻的
   * 实参」，藏在别的函数的载荷里会被记成无法判定，等于给「已经接好了」发假证书。
   */
  // 门槛是推送判定的输入，闸门本身是纯函数、不读设置：读在这里做一次，把值传进去。
  // 没给路径（测试里的轻量装配）就不落盘，判定按缺省「中」——不临时造一个文件出来当存储。
  const pushThresholdStore = deps.notificationDelivery?.thresholdFilePath
    ? createNewsPushThresholdStore(deps.notificationDelivery.thresholdFilePath)
    : undefined
  const alertOutlet = deps.notificationDelivery
    ? createNewsSentimentAlertOutlet({
        ledger: createNewsPushLedgerStore(deps.notificationDelivery.ledgerPath),
        // 回执：这一段以前把 `submit` 的返回值丢掉，于是「被拒」与「发出去了」在账本上长得一样
        // （2026-12-01 事故）。现在把平台的原话原样交回去，**状态判定不在这里做**——
        // 「合并算不算收到」只有一个地方决定（`newsSentimentAlertOutlet` 的 `ledgerWriteOf`）。
        deliver: async (alert): Promise<NewsSentimentAlertDeliverResult> => {
          const request = buildSentimentAlertRequest(alert)
          // 正文三段不齐（缺来源名 / 原文地址）就不提交。这不是「推过了」，是这次发不出去。
          if (!request) return { kind: 'not-delivered', reasonCode: 'alert-payload-incomplete' }
          const outcome = await deps.notificationDelivery!.submit({
            eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.sentimentAlert,
            ...request
          })
          // 平台的五种去向翻成**回执**——不是「它收了」，而是「通道到底怎么答的」。
          // 只有通道回执 `sent-accepted` 能算推过；合并 / 折叠 / 让渡都没有投递给读者，
          // 但平台已处理，重试也没有第二条，所以由出口记成 `failed` 的终态（契约 §账本三态）。
          switch (outcome.kind) {
            case 'accepted': {
              const push = outcome.delivery?.push?.state
              if (push === 'sent-accepted') return { kind: 'sent' }
              // 发出去了但没回执：可能已到，重试就是发两遍——交出口记终态。
              if (push === 'sent-unconfirmed') return { kind: 'unknown' }
              // 通道失败 / 被免打扰压掉 / 没排上手机档：都没到读者手里，可重试。
              return { kind: 'not-delivered', reasonCode: push === undefined ? 'submit-push-not-attempted' : 'submit-not-delivered' }
            }
            case 'rejected':
              return { kind: 'not-delivered', reasonCode: `submit-${outcome.reason}` }
            case 'merged':
              return { kind: 'merged' }
            case 'collapsed':
              return { kind: 'collapsed' }
            case 'delegated':
              return { kind: 'delegated' }
          }
        },
        now: deps.now,
        threshold: () => pushThresholdStore?.read().pushThreshold ?? 'medium'
      })
    : undefined
  /**
   * 同一进程内「试过、但没判出来」的条目（模型没给答案、规则也没命中）。
   *
   * 只用来**排序**：它们不写库，所以每一轮都会重新进候选；如果一直排在最前，模型整轮失败时
   * 每一轮都只重试同样那 20 条，老条目永远排不到。排到末尾让轮次往前走。
   * **进程内、不落库**：重启即清空，多试一次而已；落库会让「模型刚恢复」的第一次重判被挡住。
   */
  const attemptedUnjudged = new Set<string>()
  return {
    /** 页面对「强度门槛」的读写入口：与判定读的是同一份存储。没给路径时没有这一项。 */
    ...(pushThresholdStore === undefined ? {} : { pushThreshold: pushThresholdStore }),
    /**
     * 只读取当前门槛档，与 `threshold:` 那个闭包读**同一个实例**（同一份文件、同一个刷新时机）。
     * 「通知测试」按钮用它挑样例：门槛一改，样例跟着改。没接存储时回 `'medium'`——与判定缺省一致，
     * 不另造一个 store。
     */
    readPushThreshold: (): NewsSentimentTierThreshold =>
      pushThresholdStore?.read().pushThreshold ?? 'medium',
    async scoreItems(input: {
      itemIds?: string[]
      limit?: number
      /** 重建/重跑历史（读者主动重算）：不是「来了新新闻」，一条提醒都不发。 */
      rebuild?: boolean
      /** 该源的首轮采集（建档）：整轮不发，几时几百条都不该响一遍。 */
      suppressArrivalNotices?: boolean
    }): Promise<NewsSentimentScoringResult> {
      const settings = await deps.settingsStore.getSettings()
      const [providerState, modelDefaults] = await Promise.all([
        deps.getProviderState?.().catch(() => undefined) ?? Promise.resolve(undefined),
        deps.getModelDefaults?.().catch(() => undefined) ?? Promise.resolve(undefined)
      ])
      const model = resolveNewsSentimentModel({
        settings,
        modelDefaults: modelDefaults ?? null,
        providers: providerState?.providers ?? []
      })
      const modelRef =
        model.providerId && model.modelId ? `${model.providerId}:${model.modelId}` : undefined
      const useModel = settings.modelScoringEnabled && Boolean(modelRef)

      const admitted = deps.pipeline.listItems().filter(isAdmittedNewsItem)
      const requestedIds = input.itemIds?.length ? new Set(input.itemIds) : undefined
      // One number for the whole pass: how many items it may judge is also how many model calls it
      // may spend, and a retry is spent from the same allowance. A second counter would drift from
      // this one the day either changes (the lesson of the analysis budget).
      const runBudget = Math.max(1, input.limit ?? deps.maxPerRun ?? 20)
      const candidates = admitted
        .filter((item) => !requestedIds || requestedIds.has(item.itemId))
        // 有没有旧判定在写之前就要知道：**第一次判定**才算「来了条新闻」，后补/重跑都不补发。
        .map((item) => ({ item, earlier: deps.store.getLatestSentiment(item.itemId, deps.now()) }))
        .filter((entry) => !isCurrent(entry.earlier, useModel, modelRef))
        .sort((left, right) => {
          // 饿死控制（2026-11-18）：一条试过但没判出来的条目如果一直排在最前，模型整轮失败时
          // 每一轮都只重试同样那 20 条，老条目永远排不到。同一进程内把它们排到候选末尾，
          // 让轮次继续往前走；进程重启即清空（多试一次，代价可接受）。
          const leftStuck = attemptedUnjudged.has(left.item.itemId)
          const rightStuck = attemptedUnjudged.has(right.item.itemId)
          if (leftStuck !== rightStuck) return leftStuck ? 1 : -1
          return (right.item.publishedAt ?? '').localeCompare(left.item.publishedAt ?? '')
        })
        // The pass is capped; newest first so the visible window fills before older backlog.
        .slice(0, runBudget)

      let processed = 0
      let modelCount = 0
      let skipped = 0
      let failed = 0
      let unjudged = 0
      let modelCalls = 0
      /** 未评分原因计数：`unscored:<原因>` 是这一轮的事实，不是静默跳过。 */
      const unscored: Record<string, number> = {}
      const countUnscored = (reason: string): void => { unscored[reason] = (unscored[reason] ?? 0) + 1 }
      // 154 §7.1: three judgments in a row without a model answer means this run stops paying for one.
      let consecutiveModelFailures = 0

      /**
       * 同一个 UTC 日里已经有判断的条目：归并键的「同一天同一簇」要靠它们才成立。
       * 按日缓存，一轮 pass 里同一天的 20 条只读一次库；本轮新落库的条目也追加进来，
       * 否则同一批里两条讲同一件事的新闻会各拿自己的键（漏并）。
       */
      // peers（库 + 本轮）在 `newsStoryPeerReader` 里：这个文件贴着 500 行门禁，且那块职责自洽。
      const storyPeers = createNewsStoryPeerReader({
        listLatestSentiment: (input) => deps.store.listLatestSentiment(input)
      })

      /**
       * 桌面提醒的到达判据（R40 §5 的三道门槛，缺一不发）：
       * A 运行类型——`rebuild`（重跑历史）整轮不发；
       * B 条目级——`itemIds` 是 normalize 交上来的**本轮首次入库**那批，不在里面就不是新来的；
       * C 源级首次——`suppressArrivalNotices` 由采集侧按「这个源之前库内 0 条」给出，整轮不发。
       * 另加一条：这条**以前没有任何判定**（后补的判定不补发）。
       */
      // 语言只在评分这一刻读一次（通用设置），写进记录；显示按记录判。
      const language: 'zh-CN' | 'en-US' = await (deps.getAppLanguage?.() ?? Promise.resolve('zh-CN' as const))
      const providerHost = (() => {
        const state = providerState
        const provider = state?.providers?.find((entry) => entry.id === model.providerId)
        if (!provider?.baseUrl) return undefined
        try { return new URL(provider.baseUrl).host } catch { return undefined }
      })()
      const host = providerHost

      const itemJudge = createNewsSentimentItemJudge({
        invoke: deps.invoke,
        ...(deps.invokeText === undefined ? {} : { invokeText: deps.invokeText }),
        language,
        ...(host === undefined ? {} : { host }),
        takeCall: () => {
          if (modelCalls >= runBudget) return false
          modelCalls += 1
          return true
        },
        log: logNewsSentimentScoring
      })

      const arrivalIds = input.itemIds?.length ? new Set(input.itemIds) : undefined
      const arrivalNoticesAllowed = arrivalIds !== undefined && input.rebuild !== true && input.suppressArrivalNotices !== true

      for (const { item, earlier } of candidates) {
        if (!item.publishedAt) {
          failed += 1
          continue
        }
        const document = deps.store.getDocument(item.itemId)
        const hasBody = document?.state === 'available' && Boolean(document.bodyText)
        const body = hasBody ? document!.bodyText! : `${item.title}\n${item.summary ?? ''}`
        const bodyCaveats = hasBody ? [] : [NEWS_SENTIMENT_CAVEATS.bodyLimited]

        let judgment: NewsSentimentJudgment | undefined
        let modelRefUsed: string | undefined
        let promptVersion: string | undefined
        const caveats: string[] = []

        // 评分**只认模型**（用户 2026-12-07：已经有模型打分了，不需要再加入规则）。
        // 模型不可用 / 调用失败 / 判不出来 → 这条没有评分：不写任何判定行（不写 rules 行），
        // 留下具名未评分状态，下一轮再试。界面按「未评分」显示，不推送手机。
        if (!(useModel && model.providerId && model.modelId)) {
          countUnscored(settings.modelScoringEnabled ? 'model-off' : 'model-unavailable')
          unjudged += 1
          attemptedUnjudged.add(item.itemId)
          continue
        }

        const providerId = model.providerId
        const modelId = model.modelId
        let modelJudgment: NewsSentimentJudgment | null = null
        let scoredLanguageUsed: 'zh-CN' | 'en-US' | undefined, promptUsed: string | undefined
        let modelError: 'invalid' | 'failed' | 'budget' | 'degraded' = 'failed'

        if (modelCalls >= runBudget) {
          modelError = 'budget'
        } else if (consecutiveModelFailures >= CONSECUTIVE_FAILURES_BEFORE_FALLBACK) {
          modelError = 'degraded'
        } else {
          const outcome = await itemJudge.judge(
            { itemId: item.itemId, sourceId: item.sourceId, publishedAt: item.publishedAt, title: item.title },
            body,
            providerId,
            modelId
          )
          if (outcome.kind === 'ok') {
            modelJudgment = outcome.judgment
            scoredLanguageUsed = outcome.scoredLanguage
            promptUsed = outcome.promptVersion
          } else {
            modelError = outcome.error
          }
        }

        if (modelJudgment === null) {
          consecutiveModelFailures += 1
          countUnscored(
            modelError === 'invalid'
              ? 'model-invalid-output'
              : modelError === 'budget'
                ? 'model-budget-exhausted'
                : modelError === 'degraded'
                  ? 'model-degraded'
                  : 'model-unavailable'
          )
          unjudged += 1
          attemptedUnjudged.add(item.itemId)
          continue
        }
        consecutiveModelFailures = 0
        judgment = modelJudgment
        modelRefUsed = modelRef
        promptVersion = promptUsed
        // 判出来了：从「卡住的」集合里移除，下一次不用再让位。
        attemptedUnjudged.delete(item.itemId)

        // 归并键只从实体集与 UTC 日桶合成；规则兜底没有实体，因此没有键（没有键就不推）。
        const entities = judgment.entities ?? []
        // 事件类别是闭集（架构师 2026-12-02 审计阻断 1）：规则兜底没有模型输出，按 `other`（不连边）。
        const eventKind = judgment.eventKind ?? 'other'
        const peers = [...storyPeers.read(item.publishedAt)]
        const storyKey = storyKeyOf({
          itemId: item.itemId,
          publishedAt: item.publishedAt,
          entities,
          sourceId: item.sourceId,
          eventKind,
          peers
        })
        if (storyKey === undefined) {
          // 拼不出归并键是**事实**，不是静默：写明原因（没有实体 / 时间是坏的），这一条不进事件组、不触发。
          logNewsSentimentScoring({
            marker: 'mi.news-sentiment.story-key-missing',
            itemId: item.itemId,
            reason: entities.length === 0 ? 'no-entities' : 'invalid-published-at',
            sourceId: item.sourceId,
            publishedAt: item.publishedAt
          })
        }
        // 本轮后面的条目要能看见这一条（阻断 3）：先记进内存，写库之后它才在 peers 的库那半。
        storyPeers.recordScored({
          itemId: item.itemId,
          publishedAt: item.publishedAt,
          entities,
          sourceId: item.sourceId,
          eventKind,
          ...(storyKey ? { storyKey } : {})
        })

        const record: NewsSentimentRecord = {
          itemId: item.itemId,
          sourceId: item.sourceId,
          publishedAt: item.publishedAt,
          scoredAt: deps.now(),
          // 标题与来源信任度落库（v5）：按条解读要按条目身份建组、拼身份行，而重启后未重新采集的
          // 新闻只在库里——不落这两项，读者点它就只能得到「引用建不出来」。
          ...(item.title ? { title: item.title } : {}),
          ...(item.sourceTrust ? { sourceTrust: item.sourceTrust } : {}),
          polarity: judgment.polarity,
          strength: judgment.strength,
          // 置信可缺席：四问链路不问它，落库时由存储记成「不可得」，不填 50/0。
          ...(judgment.confidence === undefined ? {} : { confidence: judgment.confidence }),
          ...(scoredLanguageUsed === undefined ? {} : { scoredLanguage: scoredLanguageUsed }),
          symbols: judgment.symbols,
          reasonCode: judgment.reasonCode,
          ...(judgment.evidenceQuote ? { evidenceQuote: judgment.evidenceQuote } : {}),
          ...(entities.length > 0 ? { entities } : {}),
          eventKind,
          ...(storyKey ? { storyKey } : {}),
          ...(judgment.why ? { why: judgment.why } : {}),
          // 同一次评分调用顺带产出的中文标题：只入库供显示，不参与触发/推送。
          // 数据侧兜底（2026-12-07 界面设计签字）：超原题 2 倍或 >90 字视为没有译文，回落原文。
          ...(judgment.reasonText === undefined ? {} : { reasonText: judgment.reasonText }),
          ...(judgment.reasonState === undefined ? {} : { reasonState: judgment.reasonState }),
          ...(judgment.titleTranslationState === undefined ? {} : { titleTranslationState: judgment.titleTranslationState }),
          ...(judgment.titleZh && isUsableChineseTitle(item.title, judgment.titleZh) ? { titleZh: judgment.titleZh } : {}),
          engine: 'model',
          ...(modelRefUsed ? { modelRef: modelRefUsed } : {}),
          ...(promptVersion ? { promptVersion } : {}),
          caveats: [...new Set([...judgment.caveats, ...bodyCaveats, ...caveats])]
        }
        deps.store.upsertSentiment(record)
        // 事件驱动（2026-12-02）：判定落库这一刻就排一次分析，不等 15 分钟扫描。只对**第一次**
        // 判定排（`earlier === undefined`）——重新打分不是新事件，同一条新闻不该被再分析一遍。
        if (earlier === undefined) {
          try {
            await triggerNewsSentimentAnalysis(record)
          } catch (error) {
            // 排不上不许把这一轮评分算失败，但也不许静默：留一条按 itemId 可查的具名诊断。
            console.warn(JSON.stringify({
              marker: 'MI_ANALYSIS_NEWS_EVENT_ENQUEUE_FAILED', itemId: record.itemId,
              error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
            }))
          }
        }
        // 桌面提醒：判定写下来的这一刻判断（不是条目入库那一刻——那时还没有强度）。
        if (
          arrivalNoticesAllowed
          && earlier === undefined
          && arrivalIds?.has(item.itemId) === true
          && isNewsArrivalWorthNotifying({ title: item.title, polarity: record.polarity, strength: record.strength })
        ) {
          await notifyNewsArrival(deps.notificationDelivery?.submit, {
            itemId: record.itemId,
            headline: item.title,
            sourceName: getIntelligenceSourceDefinition(item.sourceId)?.displayName ?? item.sourceId,
            polarity: record.polarity,
            publishedAt: record.publishedAt,
            timeZone: deps.notificationDelivery?.timeZone?.() ?? 'UTC',
            // 新鲜度跟评分自己的时钟走（注入时钟也从这里来），否则测试与 `--mi-clock-z` 都看不见。
            now: deps.now()
          }, record.strength)
        }
        await Promise.resolve(
          alertOutlet?.onJudged({
            ...record,
            headline: item.title,
            url: item.url,
            sourceName: getIntelligenceSourceDefinition(item.sourceId)?.displayName ?? item.sourceId
          })
        ).catch(() => undefined)
        processed += 1
        modelCount += 1
      }

      const requestedCount = requestedIds ? requestedIds.size : admitted.length
      skipped = Math.max(0, requestedCount - candidates.length)
      // R39：新闻解读只有读者手动触发。评分这一步不再产出分析触发的候选；
      // R40 的到达通知与它的判据（`arrivalIds` / `earlier === undefined`）不受影响。
      // `rules` 只为旧调用方保留，恒 0（规则引擎已退役）；未评分原因在 `unscored` 里。
      logNewsSentimentScoringRound({
        channel: deps.invokeText === undefined ? 'json' : 'field',
        language,
        providerId: model.providerId,
        modelId: model.modelId,
        host,
        candidates: candidates.length,
        scored: modelCount,
        unjudged,
        failed,
        modelCalls,
        unscored
      })
      return { processed, model: modelCount, rules: 0, skipped, failed, unjudged, modelCalls, unscored }
    }
  }
}

/**
 * 「这条已经有当前口径的判定了吗」——**不含提示词版本**（2026-11-18 用户口径：历史不动、新条目用新尺）。
 *
 * 以前这里还比 `latest.promptVersion === NEWS_SENTIMENT_PROMPT_VERSION`，代价是：升一次版本，
 * 721 条历史全部变成「未判过」，得再花 36 轮 × 20 条的模型调用把整库刷一遍，而用户要的只是
 * 「新条目用新尺」。所以比的是**这台机器上是谁判的**（引擎 + 供应商/模型），提示词版本不参与。
 *
 * **代价写在明处**：从此改提示词**不会**自动重评任何历史。要重评必须显式发起（读者「重建」
 * 那条路，`rebuild: true`）——那是有人决定的动作，不是每次启动的副作用。
 */
function isCurrent(
  latest: NewsSentimentRecord | undefined,
  useModel: boolean,
  modelRef: string | undefined
): boolean {
  if (!latest) return false
  // 模型判定是主引擎：模型已经判过时，规则**绝不**再写一行、也不覆盖展示。
  // 模型这一轮不可用（useModel=false）时，已有模型判定直接算「当前」；只有没有模型判定才轮到规则。
  if (latest.engine === 'model') {
    return !useModel ? true : latest.modelRef === modelRef
  }
  // 已有的是规则判定：模型这一轮不可用就算当前；模型可用就让它重判一次（规则不参与覆盖）。
  return !useModel
}
