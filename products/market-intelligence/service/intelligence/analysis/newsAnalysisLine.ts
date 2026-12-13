import type { AnalysisSummary } from '../../../contracts/marketAnalysisContracts'
import type {
  NewsInterpretationBody, NewsInterpretationRecord
} from '../../../contracts/newsInterpretationContracts'
import type { AnalysisLine } from './analysisLineRegistry'
import { sourceAgentIdOfRun } from './analysisSourceAgent'
import { repairableRejection } from './analysisModelRepair'
import { newsPushGateOf } from './analysisNewsPushGate'
import { buildPublishedTimeline, makeAnalysisRecordId } from './analysisRecordBuilders'
import { newsEventTimeText, renderNewsInterpretationText } from './newsInterpretationTemplate'
import { analysisConclusionPushPolicy } from './analysisConclusionPush'
import { sourceDisplayNameFor } from '../application/sourceDisplayNames'
import { buildNewsAnalysisMessages } from './newsAnalysisPrompt'
import { toSummaryParagraphs, validateNewsInterpretation } from './newsValidation'
import { withNewsIdentityLine } from './analysisNewsIdentityRule'

/**
 * 新闻线（R39 C）。
 *
 * 自己的契约（`NewsInterpretation`）、13 条校验与三段式提示词；与市场线共用冻结快照、
 * 运行状态机、单飞、传输重试、通知投递与 IO 用量。
 *
 * 写库副作用与市场线不同：**没有**预测行、时间轴、组当前结论指针、会话摘要——
 * `recordGroupPointer: false` 是必须的：组指针是「这个组当前的市场结论」，`getWorkspaceBinding`
 * 靠它绑工作区。
 *
 * 结论推送在 2026-12-01 接上（产品经理 B′、Chief 第 5 笔）：新闻线落库之后走**同一个**构造器与
 * 同一个 notifier，判据、去重键、档位与市场线一致；不新造判定路径、不重算阈值。
 */
export const newsAnalysisLine: AnalysisLine = Object.freeze({
  analysisKind: 'news',
  // C 的提示词与输出契约都换了，版本跟着走；新闻契约的 schemaVersion 从 1 起，与市场的 3 不是一个序列。
  // v3（2026-12-07）：加「合格判据」（五个问题 + 三条一票否决 + 长度 + 说不出来也要说），
  // 新闻线与热点线共用一份文本；只改提示词，不改校验判据。
  promptVersion: 'news-analysis-v4',
  skillVersion: 'news-analysis-v1',
  outputSchemaVersion: 1,

  buildMessages(snapshot, significanceSignals, session, context) {
    return buildNewsAnalysisMessages(snapshot, significanceSignals, session, context)
  },

  validate(raw, evidence, _focus, context) {
    // 新闻线只认自己的 13 条：不跑市场线的方向/情景/背离校验（记录里没有那些块）。
    return validateNewsInterpretation(raw, evidence, {
      timeZone: context.timeZone,
      ...(context.proseLanguage === undefined ? {} : { proseLanguage: context.proseLanguage }),
      ...(context.identityLine === undefined ? {} : { identityLine: context.identityLine })
    })
  },

  repairableRejections: repairableRejection,

  async persist(run, output, deps) {
    const body = output as NewsInterpretationBody
    // 三段只算一次：校验已经把身份行拼进去、随 `deps.paragraphs` 流下来，发布侧原样落库。
    // 在这里重算（再拼一次身份行）就是「拼进去的和校验要的不是同一句」——2026-12-07 那次
    // 运行跑了 15 秒被判 news-identity-prefix-missing，起因就是这条链上有两份。
    const mapped = toSummaryParagraphs(body, deps.proseLanguage ?? 'zh-CN')
    const paragraphs = deps.paragraphs ?? (deps.identityLine === undefined
      ? mapped
      : { ...mapped, summary: withNewsIdentityLine(mapped.summary, deps.identityLine) })
    const summaryText = paragraphs.summary
    // 落库前三段非空：空段会被渲染侧静默丢掉，等于少一段（映射是唯一实现，这里只做关口）。
    // 失败码必须说「没有内容可写」，不是「写库失败」：2026-12-11 的 25 条都记成
    // `analysis-storage-failed`，把排查引向了数据库，真实原因却是第二段被拼成了空串。
    if (!summaryText.trim() || !paragraphs.change.trim() || !paragraphs.causalChain.trim()) {
      const missing = [
        ...(summaryText.trim() ? [] : ['summary']),
        ...(paragraphs.change.trim() ? [] : ['change']),
        ...(paragraphs.causalChain.trim() ? [] : ['causalChain'])
      ].join(',')
      throw new Error(`news-no-output:${missing}`)
    }
    const itemId = deps.snapshot.trigger?.itemId
    if (!itemId) throw new Error('news-interpretation-item-missing')
    const id = makeAnalysisRecordId('mi-as-', deps.idFactory())
    const record: NewsInterpretationRecord = {
      ...body,
      id, runId: run.id, itemId, createdAt: deps.now,
      ...(deps.proseLanguage === undefined ? {} : { proseLanguage: deps.proseLanguage })
    }
    // 组指针只记市场摘要；新闻记录按行取最大版本，否则同一条新闻的第二次解读会撞唯一键。
    const version = (deps.repository.latestSummaryVersion?.(run.eventGroupId) ?? 0) + 1
    const summary: AnalysisSummary = {
      id, schemaVersion: 1, analysisKind: 'news', analysisRunId: run.id, eventGroupId: run.eventGroupId, version,
      ...(deps.proseLanguage === undefined ? {} : { proseLanguage: deps.proseLanguage }),
      createdAt: deps.now,
      conclusion: {
        direction: body.outlook.direction,
        summary: summaryText,
        change: paragraphs.change,
        causalChain: paragraphs.causalChain,
        conditions: [], macro: null, evidenceStrength: null, dataGaps: []
      },
      // 市场线的记录字段在新闻记录里没有意义：留空数组，读者与任何市场面都不读它们。
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [],
      evidenceRefs: [...new Set([body.what.evidenceRefId, ...body.reading.checks.map(check => check.evidenceRefId)])],
      newsInterpretation: record
    }
    // 触发这一条新闻在快照里的两件东西：**标题**（行标题要用它，否则殿里只有一句市场线模板）
    // 与**原文链接**（推送要附，读者能点开核对原话）。快照缺它就不编——标题回落线名，链接不印。
    // 事实 id 以快照里的指针为准（`trigger.factId` 是写入时记下的那一处）；老快照没带它时才拼。
    const trigger = deps.snapshot.trigger
    const triggeredFact = trigger === undefined
      ? undefined
      : deps.snapshot.facts.find(fact => fact.factId === (trigger.factId ?? `triggered-news:${trigger.itemId}`))
    // 标题优先用**评分那次的中文译文**：快照里触发事实的 value 形如 `偏空 · 强度 4/5｜<标题>｜<引句>`，
    // 而 `composeFactValue` 写的就是 displayTitle（有译文用译文）——`subjectLabel` 常是英文原文
    // （2026-12-09 截图：有中文译文却印了英文标题）。
    const factTitle = (() => {
      const value = typeof triggeredFact?.value === 'string' ? triggeredFact.value : ''
      const segment = value.split('｜')[1]?.trim() ?? ''
      // 只认「看起来像标题」的那一段：夹具/老快照里这一位常是占位符（`title`），
      // 拿它当标题会印出「刚刚收到消息：title」。
      return segment.length >= 8 && /[\p{Script=Han}]/u.test(segment) ? segment : undefined
    })()
    const newsTitle = factTitle ?? triggeredFact?.subjectLabel?.trim()
    const newsUrl = triggeredFact?.sourceUrl
      ?? deps.snapshot.evidenceRefs.find(ref => ref.evidenceRefId === triggeredFact?.evidenceRefId)?.sourceUrl
    // 时间轴要写（用户 2026-12-07）：十二生肖殿读的就是时间轴，不写就等于把申猴干的活藏起来。
    // 市场面那三件仍不碰——预测、组当前结论指针、会话摘要（`recordGroupPointer: false`）。
    const timeline = buildPublishedTimeline(run, summary, deps.idFactory,
      newsTitle === undefined || newsTitle.length === 0 ? '舆情解读' : newsTitle)
    deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary, predictions: [], timeline, recordGroupPointer: false })
    // 深评选题包（Chief 2026-12-12）：判读落库之后，申猴判「转深评」就把这条选题打成包交给巳蛇线。
    // 转出是记录的附加物：抛错只留一行诊断，不改这次判读已经成功的事实。
    if (deps.recordNewsDeepReview !== undefined) {
      try {
        deps.recordNewsDeepReview({
          run,
          summary,
          itemId,
          ...(newsTitle === undefined || newsTitle.length === 0 ? {} : { title: newsTitle }),
          ...(newsUrl === undefined ? {} : { sourceUrl: newsUrl }),
          snapshot: {
            asOf: deps.snapshot.asOf,
            factsCount: deps.snapshot.facts.length,
            evidenceCount: deps.snapshot.evidenceRefs.length
          }
        })
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_DEEP_REVIEW_TRANSFER_FAILED',
          runId: run.id,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    /**
     * 推送门槛（用户 2026-12-13）：一条新闻最多一条推送，唯一路径是申猴判读。
     * 判据＝`deservesPush(magnitude, sensitivity)`（阈值只在 NEWS_GATE_THRESHOLDS 一处）。
     * 三字段今天还没落进这一条 → **不推 + 一行诊断**；绝不拿已作废的 strength 兜底。
     */
    const pushGate = newsPushGateOf(deps.newsPushMagnitudeOf?.({ eventGroupId: run.eventGroupId, itemId }))
    if (!pushGate.push) {
      deps.logPushDiagnostic?.({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED',
        runId: run.id, stage: 'news-gate', reason: pushGate.reason
      })
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: pushGate.reason, recordedAt: deps.now })
      return
    }
    // N12：新闻线落库之后与市场线**同一套**推送（同一个构造器、同一个 notifier）。
    // **去向不看触发入口**（用户 2026-12-07「都统一」）：系统自动跑的和读者点的一样，都推。
    // 保护另有一套，就在 notifier 里（同一故事每天一条、模块每天 30 条、去重、免打扰），
    // 那是闸，不是「手动不推」这种按来源开的豁免——把豁免写在入口上，两条入口就会慢慢长出两套。
    if (deps.notifyAnalysisConclusion === undefined) {
      // 没装通知口 ≠ 没发生：与市场线同一个码（`wiring` / `notifier-not-wired`），
      // 并落一行「这次没推，为什么」——静默 return 就是「查不出来」的来源（2026-12-09）。
      deps.logPushDiagnostic?.({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'wiring', reason: 'notifier-not-wired'
      })
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: 'notifier-not-wired', recordedAt: deps.now })
      return
    }
    // 推送正文按**五段模板**渲（用户 2026-12-07 定的最终形状），一处实现：
    // `renderNewsInterpretationText` 也是提示词读的那一份，这里只把代码该填的三项交进去——
    // 真实时刻（读者时区）、来源名、原文链接。段 2/3/4 从这份结构化记录取，不自造句子。
    // 段 1 第二行是**事件发生时间**（新闻里那件事何时发生），不是发布时间——发布时间在原文链接里，
    // 写了等于废话，更不许拿它顶替（用户 2026-12-07 口径）。正文没写就由模板印固定句。
    const pushBodyOf = (language: 'zh-CN' | 'en-US'): string => renderNewsInterpretationText({
      // 首行「刚刚收到消息：<标题>」：标题就是这条新闻的标题（用户 2026-12-09 截图要求同一行）。
      ...(newsTitle === undefined || newsTitle.length === 0 ? {} : { title: newsTitle }),
      ...((): { eventTimeText?: string } => {
        const text = newsEventTimeText(body.what.eventTime, { timeZone: deps.timeZone ?? 'UTC', language })
        return text === undefined ? {} : { eventTimeText: text }
      })(),
      // 来源名必须是**人话**：`binance-square-news` 这种内部 id 不上屏（用户 2026-12-08 截图）。
      // 取注册表里的展示名（与新闻列表同一个出处 `getIntelligenceSourceDefinition().displayName`）；
      // 查不到就**不传**，由模板按它自己的兜底处理——绝不回落成 id。
      ...(sourceNameOf(triggeredFact?.sourceId, language) === undefined ? {} : { sourceLabel: sourceNameOf(triggeredFact?.sourceId, language)! }),
      what: `${body.what.actor}${body.what.action}`.trim(),
      market: body.what.whyRelated.trim(),
      // 判断段＝方向 + 会错的条件（五段口径）。`mechanism` 现在只放传导，作废句在 `invalidationText`。
      judgement: `${analysisConclusionPushPolicy.conclusionDirectionTerms[language][body.outlook.direction]}。${(body.outlook.invalidationText ?? '').trim()}`,
      ...(newsUrl === undefined ? {} : { sourceUrl: newsUrl })
    }, language)
    const noticeBody = { 'zh-CN': pushBodyOf('zh-CN'), 'en-US': pushBodyOf('en-US') } as const
    try {
      const outcome = await deps.notifyAnalysisConclusion({
        runId: run.id,
        triggerKey: run.triggerKey,
        // 去重桶只按**故事**（事件组）：同一条新闻今天被自动跑一次、读者又点一次，是同一件事，
        // 只该响一次手机。写成「原因码 + 组」会让两个入口各占一个桶、同一条新闻推两遍。
        bucket: run.eventGroupId,
        moduleId: run.moduleId ?? null,
        // 谁发的这次运行：手机回复这条推送要落到那个角色（取不到就不传）。
        ...(sourceAgentIdOfRun(run) === undefined ? {} : { sourceAgentId: sourceAgentIdOfRun(run) }),
        cutoff: deps.snapshot.asOf,
        summary: summaryText,
        // 正文交给模板那一份：链接、段序、标题都在里面，这里不再拼一遍。
        bodyByLanguage: noticeBody,
        conclusionDirection: body.outlook.direction,
        occurredAt: deps.now
      })
      // 与市场线同一张表：`pushed` / `skipped + 原因` / `failed + 原因`（2026-12-09）。
      if (outcome !== undefined) {
        deps.repository.recordPushOutcome?.({
          runId: run.id,
          ...(outcome.state === 'pushed' ? { state: 'pushed' as const } : { state: outcome.state, reason: outcome.reason }),
          recordedAt: deps.now
        })
      }
    } catch (error) {
      // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
      const reason = error instanceof Error ? `${error.name}:${error.message}` : String(error)
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'failed', reason, recordedAt: deps.now })
    }
  }
})

/**
 * 来源 id → 读者能读的名字。查不到返回 `undefined`（**不回落成 id**：内部 slug 不上屏）。
 *
 * 出处与新闻列表一致（`getIntelligenceSourceDefinition().displayName`），不另建一张名字表。
 * 注意：注册表里的名字是英文（`Binance Square news`）；中文短名目前只在桌面文案表里，
 * 服务侧读不到——要中文名得往注册表加一个中文短名字段，那是注册表的事，不在本处硬编码。
 */
function sourceNameOf(sourceId: string | undefined, language: 'zh-CN' | 'en-US'): string | undefined {
  return sourceDisplayNameFor(sourceId, language)
}
