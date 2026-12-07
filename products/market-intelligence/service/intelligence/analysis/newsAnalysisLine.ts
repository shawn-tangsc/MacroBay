import type { AnalysisSummary } from '../../../contracts/marketAnalysisContracts'
import type {
  NewsInterpretationBody, NewsInterpretationRecord
} from '../../../contracts/newsInterpretationContracts'
import type { AnalysisLine } from './analysisLineRegistry'
import { sourceAgentIdOfRun } from './analysisSourceAgent'
import { repairableRejection } from './analysisModelRepair'
import { analysisConclusionPushEligible } from './analysisConclusionPush'
import { makeAnalysisRecordId } from './analysisRecordBuilders'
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
  promptVersion: 'news-analysis-v3',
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
    if (!summaryText.trim() || !paragraphs.change.trim() || !paragraphs.causalChain.trim()) {
      throw new Error('news-interpretation-paragraphs-empty')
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
    deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary, predictions: [], recordGroupPointer: false })
    // N12：新闻线落库之后与市场线**同一套**推送（同一个构造器、同一个 notifier、同一处原因码判据）。
    // 不新造判定路径：这里只把 notice 需要的原料凑齐——结论句、方向、引用的事实、运行自带的 moduleId。
    const triggerReasonCode = deps.repository.triggerReasonOf?.(run.id)
    if (deps.notifyAnalysisConclusion === undefined || !analysisConclusionPushEligible({
      triggerKey: run.triggerKey,
      ...(triggerReasonCode === undefined ? {} : { reasonCode: triggerReasonCode })
    })) return
    try {
      await deps.notifyAnalysisConclusion({
        runId: run.id,
        triggerKey: run.triggerKey,
        bucket: `${triggerReasonCode ?? 'signal'}:${run.eventGroupId}`,
        moduleId: run.moduleId ?? null,
        // 谁发的这次运行：手机回复这条推送要落到那个角色（取不到就不传）。
        ...(sourceAgentIdOfRun(run) === undefined ? {} : { sourceAgentId: sourceAgentIdOfRun(run) }),
        cutoff: deps.snapshot.asOf,
        summary: summaryText,
        conclusionDirection: body.outlook.direction,
        occurredAt: deps.now
      })
    } catch {
      // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
    }
  }
})
