import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { createAnalysisLineRegistry } from '@platform/ai/analysis-run/line/registry'
import type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from './analysisValidationRules'
import type { AnalysisTriggerNews } from './analysisTriggerNews'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { AnalysisKind } from '@capabilities/briefing/browser'
import type {
  AnalysisRun, AnalysisSummary, EvidenceSnapshot, Prediction, TimelineEntry
} from '@capabilities/briefing/browser'
import type { AnalysisSessionInput } from './analysisModelPrompt'
import type { AnalysisOutputRedaction, FrozenAnalysisEvidence } from './analysisOutputValidator'
import type { AnalysisContentNote } from './analysisContentNotes'
import type { TriggerFocus } from './analysisTriggerFocus'
import type { SignificanceSignal } from './significanceChangeMatcher'
import type { AnalysisConclusionNotice, AnalysisConclusionPushOutcome } from './analysisConclusionNotifier'
import { marketAnalysisLine } from './marketAnalysisLine'
import { newsAnalysisLine } from './newsAnalysisLine'

/**
 * 一条解析线要实现的东西（R39 §2）。
 *
 * 今天只有两条：市场（`market`）与新闻（`news`）。选择点只有一个——编排器拿到 run 后按
 * `run.analysisKind` 取线，其余代码不认识具体线。`run.analysisKind` 从库里读，不从处理器
 * 载荷猜：载荷跨重启不保证，run 行才是记录。
 *
 * 公共部分（冻结快照、运行状态机、单飞、传输重试、通知投递、保留、归档、IO 用量）不在
 * 这里，也不许按线分叉。
 */
export type AnalysisLinePersistDeps = Readonly<{
  repository: Readonly<{
    commitSuccessfulAnalysis: (input: Readonly<{
      runId: string
      summary: AnalysisSummary
      predictions: readonly Prediction[]
      timeline?: TimelineEntry
      /** 市场线把摘要挂成组的当前结论；新闻线不挂（组上没有市场摘要）。 */
      recordGroupPointer?: boolean
    }>) => void
    /**
     * 一次运行推送到手机的结局（2026-12-09）：按 runId 一行，`pushed` / `skipped+reason` / `failed+reason`。
     * 日志会轮转，这一行才是「那时到底推没推」的最终账；老装配不实现它就等于不落行。
     */
    recordPushOutcome?: (value: Readonly<{ runId: string; state: 'pushed' | 'skipped' | 'failed'; reason?: string; recordedAt: string }>) => void
    /** 新闻线算版本用：组指针只记市场摘要，新闻记录按行取最大版本。 */
    latestSummaryVersion?: (eventGroupId: string) => number
    /**
     * 两条线都用它算下一个版本号：`max(version) + 1`。
     *
     * 市场线原来按「组指针那一版的 +1」算，而修正不推进指针——有修正的组第二次修正会算出重复版本，
     * 撞唯一键直接整份失败（2026-11-29 用户点「重新生成」就撞的这条）。
     */
    getEventGroup?: (id: string) => Readonly<{ currentSummaryId: string | null }> | undefined
    getSummary?: (id: string) => Readonly<{ version: number }> | undefined
    triggerReasonOf?: (runId: string) => string | undefined
  }>
  /** 辰龙那档：结论落库之后往殿里写一条指针（别的线不传）。 */
  recordDragonHall?: (input: Readonly<{ run: AnalysisRun; summary: AnalysisSummary }>) => void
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
   */
  /**
   * 把这次判读拆出的素材行写进素材表（用户 2026-12-13：按字段存，不按整段存）。
   * 表归评分侧那条线建，这里只交行；不注入＝不写，写失败只记诊断、不改判读结果。
   *
   * 返回值是**写入侧出的事实**（2026-12-19 到达提醒「只发首次」）：`true` = 这次是该
   * `itemId` 的第一次判读侧写入；`false`/`undefined` = 此前已有判读侧写入（老装配按不是首次处理）。
   * 判据必须是「此前有没有过 interpretation 侧写入」，不是「此前有没有量级」——第一次没量级、
   * 第二次补出量级也不能当成新到达。
   */
  recordNewsMaterials?: (rows: readonly import('@capabilities/intelligence').NewsMaterialRow[]) => boolean | void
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
  /** 冻结快照：市场推送要写 as-of，新闻线只读不改。 */
  snapshot: EvidenceSnapshot
  now: string
  idFactory: () => string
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
  paragraphs?: import('@capabilities/briefing/browser').NewsInterpretationParagraphs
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
  newsPushMagnitudeOf?: (input: Readonly<{ eventGroupId: string; itemId?: string }>) =>
    import('@capabilities/intelligence').NewsMagnitude | undefined
  /**
   * 结论推送的**具名留痕**出口（2026-12-01）。不传就不记（headless 装配），传了就不许自己抛。
   *
   * 为什么要这个口子：提交那段原来只有 `catch {}`，于是「没推」在库里、日志里都查不到——
   * 用户报「又没推送」时只能靠反推。现在每一种出口（没进表、抛错、等不到回执）各留一行。
   */
  logPushDiagnostic?: (entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>) => void
}>

/**
 * 一次运行在提示词与校验时读得到的环境。
 *
 * `timeZone` 是读者设置时区：新闻线的 `observedAtText` 要用它与界面同一个格式化函数算出来，
 * 校验再拿同一个串比对。市场线不看它。
 */
export type AnalysisLineContext = Readonly<{
  timeZone: string
  /**
   * 这一次是**问过之后的重跑**：内容类判据不再产出问题，改为记注记并放行（用户 2026-12-09）。
   * 由编排器在第二次校验时置 true；缺省 false，于是第一次仍会产出「要问的那一问」。
   */
  settleContent?: boolean
  /**
   * 新闻身份行（编排器按完整快照算好，一次）。
   *
   * 校验与发布都读这一份；线内不再从 facts 推——冻结证据是窄切片，推不出来。
   */
  identityLine?: string
  proseLanguage?: 'zh-CN' | 'en-US'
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

/** 校验结果只对「成功/失败 + 拒收码」有共同形状；`value` 的语义由线自己拥有。 */
export type AnalysisLineValidationResult =
  | Readonly<{
    ok: true
    value: unknown
    /** 读者三段。新闻线在 `newsValidation` 里算好（已含身份行）；市场线不提供。 */
    paragraphs?: Readonly<{ summary: string; change: string; causalChain: string }>
    /** 新闻身份行：校验与发布必须用同一句，所以由校验算出、随结果流到 persist。 */
    identityLine?: string
    redactions: readonly AnalysisOutputRedaction[]
    notApplicable?: readonly AnalysisRuleNotApplicable[]
    /** 内容对不上、问过之后照发：读者可见的那一句由这里来（见 `analysisContentNotes`）。 */
    contentNotes?: readonly AnalysisContentNote[]
  }>
  | Readonly<{
    ok: false; errorCode: string; rule?: string; detail?: string
    redactions?: readonly AnalysisOutputRedaction[]
  }>

export type AnalysisLine = Readonly<{
  analysisKind: AnalysisKind
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1 | 2 | 3
  buildMessages: (
    snapshot: EvidenceSnapshot,
    significanceSignals: readonly SignificanceSignal[],
    session: AnalysisSessionInput | undefined,
    context: AnalysisLineContext
  ) => StructuredModelMessage[]
  validate: (
    raw: string,
    evidence: FrozenAnalysisEvidence,
    focus: TriggerFocus | undefined,
    context: AnalysisLineContext
  ) => AnalysisLineValidationResult
  /** 哪些拒收码值得同快照再问一遍；每条线自己定。 */
  repairableRejections: ReadonlySet<string>
  /** 写库与发布副作用。市场线写预测、时间轴、组指针、会话摘要与推送；新闻线只写记录。 */
  persist: (run: AnalysisRun, output: unknown, deps: AnalysisLinePersistDeps) => Promise<void>
}>

const registry = createAnalysisLineRegistry<AnalysisLine>(Object.freeze({
  market: marketAnalysisLine,
  news: newsAnalysisLine
}))

/**
 * 全仓唯一的选择点。类别是闭集，所以这里不会被未知值调用；万一被调用，宁可当场失败，
 * 也不把一次运行套到另一条线的提示词上。
 */
export function lineFor(analysisKind: AnalysisKind): AnalysisLine {
  return registry.lineFor(analysisKind)
}
