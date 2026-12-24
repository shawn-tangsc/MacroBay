import { buildNewsSentimentRecord } from './newsSentimentRecordBuilder'
import { admitNewsItemByTranslation } from './newsSentimentTranslationAdmission'
import { newsScoringMaterialRowsOf } from './newsSentimentMaterialRows'

import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import { triggerNewsSentimentAnalysis } from './newsSentimentAutoAnalysisReader'
import { bodyGateFor } from './newsSentimentBodyGate'
import { createModelHealthTracker } from './newsSentimentModelHealth'
import type { NewsSentimentNotificationPort } from './newsSentimentNotificationPort'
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
import { isAdmittedNewsItem } from './newsSentimentAdmission'
import { newsSentimentAdmissionGate } from './newsSentimentAdmissionGate'
import { storyKeyOf } from './newsSentimentStoryKey'
import { createNewsStoryPeerReader } from './newsStoryPeerReader'

import type {
} from '@platform/notifications/contracts/notificationContracts'
import { resolveNewsSentimentModel } from './newsSentimentSettings'
import type { NewsSentimentSettingsStore } from './newsSentimentSettingsStore'
import type { NewsSentimentStore } from './newsSentimentStore'
import type { NewsMaterialRow } from '../contracts/newsMaterialFields'
import { newsSentimentTaskIdPrefixes } from './newsSentimentIdentity'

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
  /** 「升级给申猴」的计数（正文没抓到就直接升级）：它不是评不了，是换有工具的那层去取正文。 */
  escalated: Readonly<Record<string, number>>
  /**
   * 连续多少轮「一条都没评且原因全是模型不可用」，以及这一轮序列的起点。
   * 单轮只能看到「这一轮没评」；「连续 3 轮」才是偶发与持续的分界（2026-12-11）。
   */
  consecutiveUnavailableRounds: number
  unavailableSince?: string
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
  pipeline: Readonly<{ listItems(): readonly IntelligenceItem[] }>
  store: Pick<NewsSentimentStore, 'getLatestSentiment' | 'getDocument' | 'upsertSentiment' | 'listLatestSentiment' | 'escalations' | 'modelHealth' | 'getDispatch' | 'recordAdmissionDispatch'>
  settingsStore: Pick<NewsSentimentSettingsStore, 'getSettings'>
  getProviderState?: () => Promise<ProviderState>
  invoke: NewsSentimentInvoke
  /** 纯文本调用口：**有它就换四问字段流**，没有就留在旧 JSON 分支（切换当天要能回退）。 */
  invokeText?: NewsSentimentInvokeText
  /** 语言唯一来源：通用设置的界面语言（`getAppLanguage()`）。缺省按中文界面。 */
  getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>
  now: () => string
  maxPerRun?: number
  /** 平台通知口（阈值推送 + 桌面提醒共用）：见 `newsSentimentNotificationPort`。 */
  notificationDelivery?: NewsSentimentNotificationPort
  /** 素材表写入口（用户 2026-12-13）：一次评分把解析结果按字段写行；写失败只记诊断。 */
  recordNewsMaterials?: (rows: readonly NewsMaterialRow[]) => void
  /**
   * 本地只做翻译（2026-12-16）：不再问本地判定模型任何判断问题，只翻译标题并写一条准入记录；
   * 量级权重评分与其余判读由申猴第一问开始做。
   */
  translationOnly?: boolean
  /**
   * 任务 id 前缀：缺省按平台经 runtime.configure 注入的产品身份派生（`<productId>.news-sentiment` /
   * `<productId>.news-admission`，与旧值逐字一致）；能力包不写死产品 id。调用时现取，
   * 以免装配顺序（服务先构造、运行时后配置）把前缀钉成未注入的回落值。
   */
  taskIdPrefixes?: Readonly<{ sentiment: string; admission: string }>
}) {
  const taskIdPrefixesOf = (): Readonly<{ sentiment: string; admission: string }> =>
    deps.taskIdPrefixes ?? newsSentimentTaskIdPrefixes()
  /** 连续失败轮数与首次失败时刻：模型健康是评分自己的账，与已退役的推送链无关。 */
  const modelHealth = createModelHealthTracker()

  /**
   * 同一进程内「试过、但没判出来」的条目（模型没给答案、规则也没命中）。
   *
   * 只用来**排序**：它们不写库，所以每一轮都会重新进候选；如果一直排在最前，模型整轮失败时
   * 每一轮都只重试同样那 20 条，老条目永远排不到。排到末尾让轮次往前走。
   * **进程内、不落库**：重启即清空，多试一次而已；落库会让「模型刚恢复」的第一次重判被挡住。
   */
  const attemptedUnjudged = new Set<string>()
  return {
    async scoreItems(input: {
      itemIds?: string[]
      limit?: number
      /** 重建/重跑历史（读者主动重算）：不是「来了新新闻」，一条提醒都不发。 */
      rebuild?: boolean
      /** 该源的首轮采集（建档）：整轮不发，几时几百条都不该响一遍。 */
      suppressArrivalNotices?: boolean
    }): Promise<NewsSentimentScoringResult> {
      const settings = await deps.settingsStore.getSettings()
      const providerState = await deps.getProviderState?.().catch(() => undefined)
      const model = resolveNewsSentimentModel({ settings })
      const modelRef =
        model.providerId && model.modelId ? `${model.providerId}:${model.modelId}` : undefined
      const useModel = settings.modelScoringEnabled && Boolean(modelRef)

      const admitted = deps.pipeline.listItems().filter(isAdmittedNewsItem)
      const requestedIds = input.itemIds?.length ? new Set(input.itemIds) : undefined
      // **没有任何额度**（用户 2026-12-13 第二次明确）：不再有「一轮只评 N 条」的上限。
      // 只剩「调用方显式点名要评哪些/限制条数」这一种——那是读者的动作，不是配额。
      const explicitLimit = input.limit ?? deps.maxPerRun
      const runBudget = explicitLimit === undefined ? Number.POSITIVE_INFINITY : Math.max(1, explicitLimit)
      const candidates = admitted
        .filter((item) => !requestedIds || requestedIds.has(item.itemId))
        // 有没有旧判定在写之前就要知道：**第一次判定**才算「来了条新闻」，后补/重跑都不补发。
        .map((item) => ({ item, earlier: deps.store.getLatestSentiment(item.itemId, deps.now()) }))
        .filter((entry) => !isCurrent(entry.earlier, deps.translationOnly === true ? false : useModel, modelRef))
        .sort((left, right) => {
          // 饿死控制：试过没判出来的排到末尾，进程重启即清空（多试一次，代价可接受）。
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
      /** 「升级给申猴」的计数：与 `unscored` 分开——它不是评不了，是该换有工具的那一层去取正文。 */
      const escalated: Record<string, number> = {}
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
       * 桌面提醒已**移出评分**（2026-12-19）：量级不在判定里（`record.impactGrade` 没有写入点），
       * 这里恒 `entersList(undefined) === false`，等于永不触发。判据改在申猴判读写完
       * `news_material` 那一刻用 `readNewsMagnitudeOfMaterials` 取量级后再判。
       * 下面这两个入参因此在本文件里成了**不读的旧入口**（采集侧还在传），
       * 随触发点搬走时一起下线，不要在这里重新接线。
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
        taskIdPrefix: taskIdPrefixesOf().sentiment,
        invoke: deps.invoke,
        ...(deps.invokeText === undefined ? {} : { invokeText: deps.invokeText }),
        language,
        ...(host === undefined ? {} : { host }),
        takeCall: () => {
          // 额度类拒绝已取消：这里只数调用次数做日志，不再挡任何人。
          if (Number.isFinite(runBudget) && modelCalls >= runBudget) return false
          modelCalls += 1
          return true
        },
        log: logNewsSentimentScoring
      })


      for (const { item, earlier } of candidates) {
        if (!item.publishedAt) {
          failed += 1
          continue
        }
        // 评分**只认模型**（用户 2026-12-07：已经有模型打分了，不需要再加入规则）。
        // 模型不可用 / 调用失败 / 判不出来 → 这条没有评分：不写任何判定行（不写 rules 行），
        // 留下具名未评分状态，下一轮再试。界面按「未评分」显示，不推送手机。
        if (deps.translationOnly !== true && !(useModel && model.providerId && model.modelId)) {
          countUnscored(settings.modelScoringEnabled ? 'model-off' : 'model-unavailable')
          unjudged += 1
          attemptedUnjudged.add(item.itemId)
          continue
        }

        // 准入闸（r57 P0，2026-12-25）：翻译准入只收发布 3 小时窗内、非 terminal/succeeded 的新条目。
        // 不满足不写占位行、不触发、不写 dispatch，只记具名日志（旧积压由 dispatch 迁移过滤）。
        if (deps.translationOnly === true) {
          const admission = newsSentimentAdmissionGate({
            item: { itemId: item.itemId, ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }) },
            now: deps.now(),
            dispatchOf: (itemId) => deps.store.getDispatch(itemId)
          })
          if (!admission.admitted) {
            logNewsSentimentScoring({
              marker: 'mi.news.admission-skipped',
              itemId: item.itemId,
              reason: admission.reason
            })
            skipped += 1
            continue
          }
        }
        // 正文闸：可用直接用；不可用就升级给申猴（写一行待升级记录，见 bodyGate 模块）。
        const gate = bodyGateFor(deps.store, item, deps.store.getDocument(item.itemId), deps.now())
        if (gate.kind === 'escalate') {
          escalated[gate.reason] = (escalated[gate.reason] ?? 0) + 1
          continue
        }
        const body = gate.body
        const bodyCaveats: string[] = []

        /* 本地只做翻译（2026-12-16）：不调用判定模型问任何判断问题，只翻译标题，写准入记录并触发申猴。 */
        if (deps.translationOnly === true) {
          await admitNewsItemByTranslation({
            taskIdPrefix: taskIdPrefixesOf().admission,
            item: { itemId: item.itemId, sourceId: item.sourceId, publishedAt: item.publishedAt as string, title: item.title,
              ...(item.sourceTrust === undefined ? {} : { sourceTrust: item.sourceTrust }) },
            body,
            language,
            ...(model.providerId !== undefined && model.modelId !== undefined
              ? { translationModel: { providerId: model.providerId, modelId: model.modelId } }
              : {}),
            providerState,
            invokeText: deps.invokeText,
            takeCall: () => {
              if (Number.isFinite(runBudget) && modelCalls >= runBudget) return false
              modelCalls += 1
              return true
            },
            store: deps.store,
            ...(deps.recordNewsMaterials === undefined ? {} : { recordNewsMaterials: deps.recordNewsMaterials }),
            shouldTrigger: earlier === undefined,
            now: deps.now
          })
          attemptedUnjudged.delete(item.itemId)
          processed += 1
          modelCount += 1
          continue
        }

        let judgment: NewsSentimentJudgment | undefined
        let modelRefUsed: string | undefined
        let promptVersion: string | undefined
        const caveats: string[] = []

        const providerId = model.providerId ?? ''
        const modelId = model.modelId ?? ''
        let modelJudgment: NewsSentimentJudgment | null = null
        let scoredLanguageUsed: 'zh-CN' | 'en-US' | undefined, promptUsed: string | undefined
        let modelError: 'invalid' | 'failed' | 'budget' | 'degraded' = 'failed'

        if (Number.isFinite(runBudget) && modelCalls >= runBudget) {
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

        const record = buildNewsSentimentRecord({
          item: {
            itemId: item.itemId,
            sourceId: item.sourceId,
            publishedAt: item.publishedAt,
            title: item.title,
            ...(item.sourceTrust === undefined ? {} : { sourceTrust: item.sourceTrust })
          },
          judgment,
          ...(scoredLanguageUsed === undefined ? {} : { scoredLanguage: scoredLanguageUsed }),
          entities,
          eventKind,
          ...(storyKey ? { storyKey } : {}),
          ...(modelRefUsed ? { modelRef: modelRefUsed } : {}),
          ...(promptVersion ? { promptVersion } : {}),
          bodyCaveats,
          caveats,
          now: deps.now()
        })
        try {
          deps.store.upsertSentiment(record)
        } catch (error) {
          // 判定写不进去：这条算失败（`failed`），**不进** `unjudged`——「没存住」与「模型没给分」是两件事，
          // 混进 `unjudged` 会把统计说错。不写半条判定、不跑素材/通知、不加 checkpoint：
          // 没有判定行，`isCurrent` 不成立，下一轮自然还是候选。
          // 行为变化（不是纯修复）：这个 throw 以前会穿出整轮，catch 住之后，其余候选与轮末
          // `modelHealth.observe/write`、结局日志会照常执行。
          failed += 1
          logNewsSentimentScoring({
            marker: 'mi.news-sentiment.upsert.failed',
            itemId: record.itemId,
            reason: error instanceof Error ? error.message : String(error)
          })
          continue
        }
        // 素材行（用户 2026-12-13）：按字段存，深评取素材直接 select，不再解析整段原文。
        // 写失败只记诊断——素材是附加物，不许影响这条评分结果。
        if (deps.recordNewsMaterials !== undefined) {
          try {
            deps.recordNewsMaterials(newsScoringMaterialRowsOf(record, deps.now()))
          } catch (error) {
            console.warn(JSON.stringify({
              marker: 'mi.news-sentiment.material-write-failed',
              itemId: record.itemId,
              reason: error instanceof Error ? error.message : String(error)
            }))
          }
        }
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
        processed += 1
        modelCount += 1
      }

      const requestedCount = requestedIds ? requestedIds.size : admitted.length
      skipped = Math.max(0, requestedCount - candidates.length) + skipped
      // R39：新闻解读只有读者手动触发。评分这一步不再产出分析触发的候选。
      // 到达提醒不在这里（见上方「已移出评分」那段）。
      // `rules` 只为旧调用方保留，恒 0（规则引擎已退役）；未评分原因在 `unscored` 里。
      modelHealth.observe({ scored: modelCount, candidates: candidates.length, unscored, now: deps.now() })
      const health = modelHealth.snapshot()
      // 落库：查询侧要读它来出「打分模型暂时不可用」那行，组件里不许再算一遍。
      deps.store.modelHealth.write({ ...health, now: deps.now() })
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
        unscored,
        escalated,
        // 连续失败轮数与首次失败时刻：判「偶发还是持续」只能靠这两个数。
        ...health
      })
      return {
        processed, model: modelCount, rules: 0, skipped, failed, unjudged, modelCalls, unscored, escalated,
        ...health
      }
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
