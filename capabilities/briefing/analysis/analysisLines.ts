import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { AnalysisKind } from '@capabilities/briefing/browser'
import type {
  AnalysisRun, AnalysisSummary, EvidenceSnapshot, NewsInterpretationParagraphs, Prediction, TimelineEntry
} from '@capabilities/briefing/browser'
import { createNewsAnalysisLine, type NewsMagnitude, type NewsMaterialRow } from '@capabilities/intelligence'
import {
  createAnalysisRunService as createPlatformRunService,
  type AnalysisRunDispatch as PlatformAnalysisRunDispatch,
  type AnalysisRunEnqueueInput as PlatformAnalysisRunEnqueueInput,
  type AnalysisRunModelRef as PlatformAnalysisRunModelRef,
  type AnalysisRunRecovery as PlatformAnalysisRunRecovery,
  type AnalysisRunService as PlatformAnalysisRunService
} from '@platform/ai/analysis-run/run/service'
import type {
  AnalysisLine as PlatformAnalysisLine,
  AnalysisLineContext as PlatformAnalysisLineContext,
  AnalysisLinePersistDeps as PlatformAnalysisLinePersistDeps,
  AnalysisLineValidationResult as PlatformAnalysisLineValidationResult
} from '@platform/ai/analysis-run/line/contracts'
import type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from '@platform/ai/analysis-run/validation/rules'
import type { AnalysisTriggerNews } from '@capabilities/intelligence'
import type { AnalysisSessionInput } from '@platform/ai/analysis-run/contracts/sessionInput'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import type { AnalysisOutputRedaction, FrozenAnalysisEvidence } from '@capabilities/market-open'
import type { AnalysisContentNote } from '@platform/ai/analysis-run/run/contentNotes'
import type { TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import type { SignificanceSignal } from '@platform/ai/analysis-run/run/significanceChangeMatcher'
import type { AnalysisConclusionNotice, AnalysisConclusionPushOutcome } from '../notifications/analysisConclusionNotifier'
import { marketRuntimeLine, sourceAgentIdOfRun } from './marketRuntimeLine'
import { assignNewsAnalysisAuthorForRun } from './analysisRoleBindings'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'

function newsAnalysisLineOf(vocabulary: MarketAnalysisReadableNames) {
  return createNewsAnalysisLine({
    catalog: productSourceCatalogReader,
    vocabulary,
    sourceAgentIdOfRun
  })
}

type AnalysisLineParagraphs = Readonly<{ summary: string; change: string; causalChain: string }>

/**
 * 一条解析线要实现的东西（R39 §2）。
 *
 * 公共契约在平台 `line/contracts`；这里由市场/新闻能力各自补齐领域类型与副作用，并注册两条线。
 */
type AnalysisLinePersistExtras = Readonly<{
  /** 辰龙那档：结论落库之后往殿里写一条指针（别的线不传）。 */
  recordDragonHall?: (input: Readonly<{ run: AnalysisRun; summary: AnalysisSummary }>) => void
  /** §9.45：分析成功落库后，summary 带 postCard 时调用（送观点池由装配注入；失败只日志不改分析结果）。 */
  recordAnalysisPostCard?: (input: Readonly<{ run: AnalysisRun; summary: AnalysisSummary }>) => void | Promise<void>
  /**
   * 新闻线：判读落库之后，申猴判了「转深评」就把选题打成包交给巳蛇线（Chief 2026-12-12）。
   * 判否/缺席由回调自己判；**抛错不许影响发布**（调用点自己接住）。
   */
  recordNewsDeepReview?: (input: Readonly<{
    run: AnalysisRun
    summary: AnalysisSummary
    itemId: string
    title?: string
    sourceUrl?: string
    snapshot?: Readonly<{ asOf?: string; factsCount?: number; evidenceCount?: number }>
  }>) => void
  /**
   * 把这次判读拆出的**素材行**写进素材表（用户 2026-12-13：按字段存，不按整段存）。
   * 表归评分侧那条线建，这里只交行；不注入＝不写（老装配一字不变），写失败只记诊断、不改判读结果。
   *
   * 返回值是**写入侧出的事实**（2026-12-19 到达提醒「只发首次」）：`true` = 这次是该
   * `itemId` 的第一次判读侧写入；`false`/`undefined` = 此前已有判读侧写入（老装配按不是首次处理）。
   */
  recordNewsMaterials?: (rows: readonly NewsMaterialRow[]) => boolean | void
  /**
   * 桌面到达提醒（2026-12-19 行为修复）：**素材写成功之后**调用。
   *
   * 读口与提交都在装配侧（`createNewsArrivalNotifier`），这里只交这一条的标识；量级从
   * `news_material` 读，**不回落** `record.impactGrade`/`strength`。抛错不许影响判读结果，
   * 调用点自己接住。
   */
  notifyNewsArrivalFromMaterials?: (input: Readonly<{
    itemId: string
    headline: string
    sourceName?: string
    publishedAt: string
    timeZone: string
    now: string
  }>) => Promise<void>
  proseLanguage?: 'zh-CN' | 'en-US'
  /**
   * 读者时区：新闻线要把「真实时刻」按读者时区写进推送第一段（`刚刚收到消息` 下面那一行）。
   *
   * 以前 persist 没有时区入口，所以身份行只能由校验算好传下来；推送的五段模板同样要时间行，
   * 这里补一个入口，免得为了一个时间串再复制一份格式化。缺省按 UTC 格式化——宁可时区不同，
   * 也不许把时刻写成「刚刚」。
   */
  timeZone?: string
  /**
   * 新闻身份行（校验时按读者时区算好，随结果流下来）。
   *
   * 为什么必须从校验传下来、不在 persist 重算：重算要时区，而 persist 没有时区入口；
   * 两处各算一次迟早会漂，漂了就是「校验说以身份行开头、发布出去却没有」。
   */
  identityLine?: string
  /**
   * 新闻线的三段（含身份行），由校验算好、原样交给发布侧。
   *
   * 给了就**不再自己拼**：发布侧重算一次就是「拼进去的和校验要的不是同一句」（2026-12-07）。
   */
  paragraphs?: NewsInterpretationParagraphs
  /**
   * 周档写预测台账要读「此刻是哪一档」：判读状态机给的闭集 id（`risk-off` 这类），**不是正文**。
   *
   * 缺省＝这条线不读档位：周档那一跑因此不写预测（`no-regime`），并留一行具名痕迹——
   * 不拿占位档顶上（那会在台账里造一条永远成立的假判断）。
   */
  readRegime?: (input: Readonly<{ asOf: string }>) => string | undefined
  notifyAnalysisConclusion?: (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome | void>
  /**
   * 判读推送的门槛输入（用户 2026-12-13）：评分侧 GDELT 三字段（`magnitude` / `sensitivity`）。
   * 不给或给不出＝「不知道」，按不推处理并留一行诊断——**不拿已作废的 strength 兜底**。
   */
  newsPushMagnitudeOf?: (input: Readonly<{ eventGroupId: string; itemId?: string }>) => NewsMagnitude | undefined
  /**
   * 结论推送的**具名留痕**出口（2026-12-01）。不传就不记（headless 装配），传了就不许自己抛。
   */
  logPushDiagnostic?: (entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>) => void
}>

export type AnalysisLinePersistDeps = PlatformAnalysisLinePersistDeps<
  AnalysisLinePersistExtras,
  EvidenceSnapshot,
  AnalysisSummary,
  Prediction,
  TimelineEntry
>

type AnalysisLineContextExtras = Readonly<{
  /**
   * 新闻身份行（编排器按完整快照算好，一次）。
   *
   * 校验与发布都读这一份；线内不再从 facts 推——冻结证据是窄切片，推不出来。
   */
  identityLine?: string
  /**
   * 本次运行的导读（按触发来源选中的那一节）。
   *
   * 缺席是正常路径：来源认不出时按共用骨架跑。装配错（给了档却拿不到正文）在解析处就抛，
   * 不会以「空字符串」的样子流到这里。
   */
  profile?: Readonly<{ id: string; text: string }>
  /**
   * 这次运行**自己的**触发来源：运行行上的 `module_id` 与 `trigger_key`（R44）。
   *
   * 校验按它分档（市场状态档要拿规则名取腿）。只读运行行，**不反查账本**：账本行是另一次
   * 尝试的判定，拿它判这次运行会把两件事混成一件。
   */
  trigger?: Readonly<{ moduleId?: ModuleSignalModuleId | null; triggerKey: string; triggerEventKey?: string | null
    /** 盘口两轮时第一轮不要求 sessionPlan（第二轮补齐后再判）。 */
    requireSessionPlan?: boolean }>
  /** 舆情档：这次运行是哪一条新闻引起的（编排器从账本读出来；读不到不走这里）。 */
  newsAnchor?: AnalysisNewsAnchor
  /**
   * 这次运行对应的那条新闻的身份（标题/来源/发布时间）。舆情档才可能有。
   * 由编排器在读侧解析（账本 story 键 → itemId → 新闻文档），提示词与校验读同一份。
   */
  triggeredNews?: AnalysisTriggerNews
}>

export type AnalysisLineContext = PlatformAnalysisLineContext<AnalysisLineContextExtras>

/** 校验结果只对「成功/失败 + 拒收码」有共同形状；`value` 的语义由线自己拥有。 */
export type AnalysisLineValidationResult = PlatformAnalysisLineValidationResult<
  unknown,
  AnalysisLineParagraphs,
  AnalysisOutputRedaction,
  AnalysisRuleNotApplicable,
  AnalysisContentNote
>

export type AnalysisLine = Readonly<Omit<PlatformAnalysisLine<
  AnalysisLinePersistDeps,
  EvidenceSnapshot,
  SignificanceSignal,
  AnalysisSessionInput,
  AnalysisLineContext,
  TriggerFocus,
  FrozenAnalysisEvidence,
  unknown,
  AnalysisLineParagraphs,
  AnalysisOutputRedaction,
  AnalysisRuleNotApplicable,
  AnalysisContentNote,
  AnalysisRun
>, 'buildMessages'>>

/**
 * 全仓唯一的选择点。类别是闭集，所以这里不会被未知值调用；万一被调用，宁可当场失败，
 * 也不把一次运行套到另一条线的提示词上。
 */
export function lineOf(analysisKind: AnalysisKind, vocabulary: MarketAnalysisReadableNames): AnalysisLine {
  return analysisKind === 'news' ? newsAnalysisLineOf(vocabulary) : marketRuntimeLine
}

/** 本产品的运行行策略（版本、账本前缀、重启窗口）。平台服务的内核不写死这些产品值。 */
export const analysisRunPolicy = Object.freeze({
  version: 'cryptoMarketAnalysisTriggerPolicy.v1',
  triggerLedgerIdPrefix: 'mi-ledger-',
  restartInitialWindowMs: 30 * 60 * 1_000
})

export type AnalysisRunDispatch = PlatformAnalysisRunDispatch
export type AnalysisRunRecovery = PlatformAnalysisRunRecovery
export type AnalysisRunModelRef = PlatformAnalysisRunModelRef
export type AnalysisRunEnqueueInput = PlatformAnalysisRunEnqueueInput
export type AnalysisRunService = PlatformAnalysisRunService<AnalysisRun>

export function createAnalysisRunService(
  deps: Parameters<typeof createPlatformRunService<AnalysisRun>>[0],
  vocabulary: MarketAnalysisReadableNames
): AnalysisRunService {
  const newsLine = newsAnalysisLineOf(vocabulary)
  return createPlatformRunService<AnalysisRun>(deps, {
    policy: analysisRunPolicy,
    lineFor: analysisKind => analysisKind === 'news' ? newsLine : marketRuntimeLine,
    // 新闻分析作者池：入队临界区绑定作者（白尾/朱尾专职；青尾/墨尾主职责空闲参与；不回落申猴）。
    assignAuthorForRun: (input) => assignNewsAnalysisAuthorForRun({
      analysisKind: input.analysisKind,
      moduleId: input.moduleId,
      triggerKey: input.triggerKey,
      runs: input.runs
    })
  })
}
