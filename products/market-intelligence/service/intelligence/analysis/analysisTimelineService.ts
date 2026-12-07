import { roleKeyOfDshBotId } from '@platform/desktop/main/dsh/dshProcessAccess'
import { marketAnalysisTimelineLimits } from '../../../contracts/marketAnalysisTimelineLimits'
import type { MarketAnalysisChangeViewShape } from '../../../contracts/marketAnalysisChangeViewFields'
import { signalModuleIdOfTriggerKey, type ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import type { AnalysisRun, AnalysisSummary, Prediction, TimelineEntry } from '../../../contracts/marketAnalysisContracts'
import { analysisWorkspacePolicy, type AnalysisFollowUpInput } from '../../../contracts/analysisWorkspaceContracts'
import { parseSignalEvidence } from '../../../contracts/moduleSignalEvidence'
import { projectTriggerStatus, type TriggerStatus, type TriggerStatusRow } from './triggerStatusProjection'
import type { AnalysisTriggerNewsResolution } from './analysisTriggerNews'
import { withSnapshotChange } from './snapshotChange'
import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import type { AnalysisRecordReader } from '../store/analysisRecordReader'
import { predictionView, type PredictionView } from './analysisPredictionView'
import { getSource } from '../application/providerRegistry'

type ComparableSnapshot = Pick<EvidenceSnapshot, 'id' | 'eventGroupId' | 'createdAt' | 'snapshotHash' | 'facts' | 'missingDomains' | 'caveats' | 'evidenceRefs' | 'change'>

type Repository = Readonly<{
  listTimeline: (input: { eventGroupId?: string; cursor?: string | null; limit?: number }) => { items: readonly TimelineEntry[]; nextCursor: string | null }
  getTimelineEntry?: (id: string) => TimelineEntry | undefined
  /**
   * The group's own identity. Both extra fields are optional: the group row may be an older shape,
   * and a test double that only knows the summary pointer must keep working.
   */
  getEventGroup: (id: string) => { id: string; currentSummaryId: string | null; groupType?: string; mergeKey?: string } | undefined
  getSnapshot?: (id: string) => (ComparableSnapshot & { asOf: string; dataCutoff: string }) | undefined
  listSnapshots?: (eventGroupId: string) => readonly ComparableSnapshot[]
  getRun: (id: string) => AnalysisRun | undefined
  getSummary: (id: string) => AnalysisSummary | undefined
  getSummaryForRun: (analysisRunId: string) => AnalysisSummary | undefined
  listPredictions: (summaryId: string) => readonly Prediction[]
  listTriggerLedger?: (eventGroupId: string) => readonly (TriggerStatusRow & { evidenceJson?: string | null })[]
  /**
   * 只有已发布运行会写时间轴行；排队/运行中/失败的运行靠它补进来。
   *
   * 走读侧 reader（R39 §5.3）：它在这里过滤 `analysisKind:'market'`，新闻解读的运行绝不
   * 出现在市场时间轴上。绕开它直接读 run 表，就是那条已知泄漏点。
   */
  records?: Pick<AnalysisRecordReader, 'listRuns'>
}>

/**
 * Renderer-facing description of what moved in a snapshot.
 *
 * The compact encoding (`~metric:old->new`) is for the model and for hashing; a
 * reader needs the subject, the unit and a countable summary, so the renderer gets
 * those instead of internal fact and evidence identifiers.
 *
 * 形状由契约给（`contracts/marketAnalysisChangeViewFields`），这里只是历史名字；键表两侧同一份，
 * 服务端投影多一个键、渲染端精确键集没跟上，整条详情就读不出。
 */
export type RendererChangeView = MarketAnalysisChangeViewShape

/**
 * 一次运行在时间轴上的状态：发布过的行是前三种；**还没发布**的运行补成 `running` / `failed`。
 *
 * 用 `running` 而不是 `pending`：`pending` 在文案表里已经是预测条目的「待验证」，同一个 token
 * 两种含义，时间轴、最新结论卡、结论详情、详情抽屉四个页面必然分叉。`running` 本来就在运行
 * 状态词表里，一处一词。
 */
export type RendererTimelineStatus = TimelineEntry['status'] | 'running' | 'failed'

export type RendererTimelineEntry = Readonly<Omit<Pick<TimelineEntry, 'id' | 'eventGroupId' | 'analysisRunId' | 'kind' | 'status' | 'occurredAt' | 'summaryRef' | 'safeTitle' | 'safeExcerpt' | 'direction' | 'version'>, 'status'> & {
  status: RendererTimelineStatus
  /**
   * 正文四段（结论 / 论据 / 判断 / 操作建议），**每段一段自然话、不带标签**（用户 2026-12-07：
   * 「就像正常人在给我说话」）。空段不进来；行里按段渲染成独立块、段间空行。
   *
   * 只有一句 `safeExcerpt` 的时候读者只看到结论首句——四段都在库里，界面却没印出来。
   */
  narrativeSections?: readonly string[]
  triggerBasis?: TimelineTriggerBasis // 与详情同一函数同一份证据（旧主进程不带，渲染层回退 triggerStatus.signalBasis）
  /** 芯片的置信度（方向在 `direction` 上）：短版四段之外单独一行，不与正文同段。 */
  narrativeConfidence?: '高' | '中' | '低'
  /**
   * 同一次运行稳定不变的键：`running` → `published` / `failed` 之间不变，界面靠它就地把那
   * 一行换状态、行数不变（`id` 会从 `run:<runId>` 变成真实时间轴行 id）。没有运行的旧行用
   * `entry:<id>`。
   */
  runKey: string
  /** `failed` 行上运行自己的失败码；界面遇到未知码兜一句「解析失败」，不把码印给读者。 */
  failureCode: string | null
  /** Why the newest automatic decision for this group happened, or why it did not. */
  triggerStatus: TriggerStatus | null
  /**
   * 徽记来源：那次运行自己的 `module_id`，三态原样透传（缺席／`null`／有值）。
   * 渲染层只读它，不从触发键里解析模块。
   */
  moduleId?: ModuleSignalModuleId | null
  /** 那次运行自己的触发键；只在模块缺席时用来判 `schedule.*` / `manual.*`。 */
  triggerKey?: string
  /**
   * Which kind of event this row belongs to (`macro`, `sentiment`, `funding`, ...).
   *
   * A page spans several event groups, and two rows published seconds apart are two different
   * events, not a duplicate: without this the list reads as the same conclusion posted twice.
   */
  groupType: string | null
  /** The group's own subject (a news headline, a series name) — what the conclusion is about. */
  groupSubject: string | null
}>
import type { RendererBriefingEntry } from './analysisTimelineBriefing'
import { narrativeSectionsOf } from './analysisTimelineNarrativeSections'
import { readRunTriggerBasis, type TimelineTriggerBasis } from './analysisTimelineTriggerBasis'
export type { RendererBriefingEntry }

export type RendererTimelinePage = Readonly<{
  schemaVersion: 1
  items: readonly RendererTimelineEntry[]
  /** 日报行（一期一条）。`undefined` 与空数组是两种状态：读不到 / 这段确实没有。 */
  briefings?: readonly RendererBriefingEntry[]
  nextCursor: string | null
}>

export function createAnalysisTimelineService(deps: Readonly<{
  repository: Repository
  /** 读者时区：时间线的「哪个开盘」按它换算。 */
  timeZone: () => string
  createFollowUpSession?: (input: AnalysisFollowUpInput) => Promise<string>
  /**
   * 舆情档「这条解读对应哪条新闻」（用户 2026-12-02）。身份在账本里，缺的只是投影；
   * 不传时（headless/测试装配）这一项不出现——「没装配」与「认不出」分开。
   */
  readTriggerNews?: (run: AnalysisRun) => AnalysisTriggerNewsResolution
}>): Readonly<{
  listTimeline: (input: { eventGroupId?: string; cursor?: string | null; limit?: number }) => RendererTimelinePage
  getTimelineEntry: (id: string) => RendererTimelineEntry
  getAnalysisRun: (id: string) => Readonly<Pick<AnalysisRun, 'id' | 'eventGroupId' | 'analysisPhase' | 'status' | 'failureCode' | 'queuedAt' | 'startedAt' | 'completedAt' | 'triggerKey' | 'moduleId'> & { asOf: string; dataCutoff: string; evidenceCount: number; change: RendererChangeView | null; initialRunCompletedAt?: string; failureDetailCode?: string; triggerNews?: AnalysisTriggerNewsResolution; dataSources?: readonly Readonly<{ sourceId: string; label: string; registered: boolean }>[] }>
  getSummary: (id: string) => Readonly<AnalysisSummary>
  listPredictions: (summaryId: string) => readonly PredictionView[]
  startFollowUp: (input: { eventGroupId: string; analysisRunId: string; existingSessionId?: string }) => Promise<{ agentId: string; sessionId: string; eventGroupId: string; analysisRunId: string }>
}> {
  function listTimeline(input: { eventGroupId?: string; cursor?: string | null; limit?: number }): RendererTimelinePage {
    const page = deps.repository.listTimeline(input)
    // One group can own several rows on a page (an analysis and its review, an event and its
    // update), and the name is read per row: without this the same group row was read once per row.
    const groups = new Map<string, { groupType: string | null; groupSubject: string | null }>()
    const groupFor = (eventGroupId: string) => {
      const cached = groups.get(eventGroupId)
      if (cached) return cached
      const resolved = readGroup(deps, eventGroupId)
      groups.set(eventGroupId, resolved)
      return resolved
    }
    const items = page.items.map(entry => toTimelineEntry(entry, readSummary(deps, entry), readTriggerStatus(deps, entry), groupFor(entry.eventGroupId), runOf(deps, entry), readRunTriggerBasis(deps.repository, entry)))
    // 翻页不注入：正在跑的运行永远属于最新那一屏，往历史页里塞反而会让游标对不上。
    if (input.cursor) return { schemaVersion: 1, items, nextCursor: page.nextCursor }
    const represented = new Set(items.flatMap(item => item.analysisRunId ? [item.analysisRunId] : []))
    return {
      schemaVersion: 1,
      items: [...unpublishedRunEntries(deps, groupFor, input.eventGroupId, represented), ...items]
        .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id)),
      nextCursor: page.nextCursor
    }
  }

  function getTimelineEntry(id: string): RendererTimelineEntry {
    const entry = deps.repository.getTimelineEntry?.(id)
    if (!entry) throw new Error('analysis-timeline-entry-not-found')
    return toTimelineEntry(entry, readSummary(deps, entry), readTriggerStatus(deps, entry), readGroup(deps, entry.eventGroupId), runOf(deps, entry), readRunTriggerBasis(deps.repository, entry))
  }

  function getAnalysisRun(id: string) {
    const run = deps.repository.getRun(id)
    if (!run) throw new Error('analysis-run-not-found')
    const snapshot = deps.repository.getSnapshot?.(run.snapshotId)
    if (!snapshot) throw new Error('analysis-snapshot-not-found')
    // `triggerKey` 跟着详情走：读者要知道这次是怎么触发的（用户 2026-11-27），而它是运行记录上
    // 唯一能回答这件事的一列，界面不该为了它再发一次请求。
    // 复盘的详情要说清「跟哪一份比」：首份的完成时刻由服务端算一处，界面不再自己找一遍。
    const initialRunCompletedAt = run.analysisPhase === 'initial'
      ? undefined
      : deps.repository.records?.listRuns({ analysisKind: run.analysisKind, eventGroupId: run.eventGroupId })
          ?.filter(candidate => candidate.analysisPhase === 'initial' && candidate.completedAt !== null)
          .map(candidate => candidate.completedAt as string)
          .sort()[0]
    const triggerEvidence = readTriggerEvidence(run.id, run.eventGroupId)
    // 舆情档：这条解读对应哪条新闻。三种结果（认得出／认不出／读不到）各自一种形状，
    // 界面据此分别说「对应：…」「没记录是哪条新闻」「读不到」——不许合并成空白。
    const triggerNews = deps.readTriggerNews?.(run)
    const dataSources = readDataSources(snapshot)
    // `failureDetailCode` 跟着详情走（用户 2026-11-30）：失败原因要到得了界面，界面才有「为什么」可说；
    // 这一列是写入时的事实记录，这里只透传，不重判。
    return { id: run.id, eventGroupId: run.eventGroupId, analysisPhase: run.analysisPhase, status: run.status, failureCode: run.failureCode, ...(run.failureDetailCode ? { failureDetailCode: run.failureDetailCode } : {}), queuedAt: run.queuedAt, startedAt: run.startedAt, completedAt: run.completedAt, triggerKey: run.triggerKey, ...(displayModuleIdOf(run) === undefined ? {} : { moduleId: displayModuleIdOf(run) as ModuleSignalModuleId | null }), ...(triggerEvidence === undefined ? {} : { triggerEvidence }), ...(triggerNews === undefined ? {} : { triggerNews }), ...(dataSources.length === 0 ? {} : { dataSources }), asOf: snapshot.asOf, dataCutoff: snapshot.dataCutoff, evidenceCount: snapshot.evidenceRefs.length, change: changeViewFor(run, deps.repository), ...(initialRunCompletedAt === undefined ? {} : { initialRunCompletedAt }) }
  }

  /**
   * 这次运行的触发依据：**从记录里读**，不在这里按今天的常量重算。
   *
   * 账本行的证据是判定那一刻写下的（规则 id + 当时读数）。老记录、定时盘口、读者重跑没有这份
   * 证据——返回 `undefined`，界面据此写「这次没记录触发依据」，绝不补一个看起来合理的数字。
   */
  function readTriggerEvidence(runId: string, eventGroupId: string) {
    const readLedger = deps.repository.listTriggerLedger
    if (readLedger === undefined) return undefined
    let rows: readonly (TriggerStatusRow & { evidenceJson?: string | null })[]
    try {
      rows = readLedger(eventGroupId)
    } catch {
      // 读不到账本不是「没有依据」也不是「没触发」：让这一行不出现，别编。
      return undefined
    }
    for (const row of [...rows].reverse()) {
      if (row.analysisRunId !== runId) continue
      const evidence = parseSignalEvidence(row.decision, row.evidenceJson ?? null)
      if (evidence === null) continue
      // 一批信号里第一条就是被判成主因的那条（严重度最高），与提示词的截断顺序一致。
      if ('signals' in evidence) {
        const entry = evidence.signals[0]
        if (entry === undefined) continue
        return { ruleId: entry.ruleId, values: { ...entry.values } }
      }
      return { values: { ...evidence.values } }
    }
    return undefined
  }

  /**
   * 这一屏「用了哪些数据源」：**从冻结快照里真实存在的证据引用取**，按 sourceId 去重。
   *
   * 源名由快照自带（`sourceLabel`），界面与模型都不许自己写一个源名。一条证据都没有时返回空数组，
   * 界面据此整行不渲染——画一个空的「数据来源：」比不画更糟：读者会以为这一次没有数据。
   */
  function readDataSources(snapshot: ComparableSnapshot) {
    const seen = new Map<string, { label: string; registered: boolean }>()
    for (const ref of snapshot.evidenceRefs) {
      const sourceId = String((ref as { sourceId?: unknown }).sourceId ?? '')
      if (sourceId.length === 0 || seen.has(sourceId)) continue
      // 来源 id 不给人看（2026-12-02 用户：「详情的数据来源不许出现内部 id」）：
      // 名字从**来源注册表**取，不另造一张表；注册表里没有的老 id 原样给出，
      // 由界面标「未登记的来源」——不静默丢，也不假造一个名字。
      const displayName = getSource(sourceId)?.displayName
      seen.set(sourceId, {
        label: displayName ?? String((ref as { sourceLabel?: unknown }).sourceLabel ?? sourceId),
        // 注册表里有这个源才算「登记过」：没有的不静默丢、也不假造名字，界面据此标「未登记的来源」。
        registered: displayName !== undefined
      })
    }
    return [...seen].map(([sourceId, value]) => ({ sourceId, ...value }))
      .sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  }

  function getSummary(id: string): AnalysisSummary {
    const summary = deps.repository.getSummary(id)
    if (!summary) throw new Error('analysis-summary-not-found')
    return structuredClone(summary)
  }

  function listPredictions(summaryId: string) {
    if (!deps.repository.getSummary(summaryId)) throw new Error('analysis-summary-not-found')
    // 固定投影（`predictionView`）：键集与渲染端校验读同一份键表，多一个键就是整条详情读不出。
    return deps.repository.listPredictions(summaryId).map(predictionView)
  }

  async function startFollowUp(input: { eventGroupId: string; analysisRunId: string; existingSessionId?: string }) {
    const group = deps.repository.getEventGroup(input.eventGroupId)
    const run = deps.repository.getRun(input.analysisRunId)
    if (!group || !run || run.eventGroupId !== group.id || run.status !== 'succeeded') throw new Error('analysis-event-group-not-found')
    const summary = deps.repository.getSummaryForRun(run.id)
    if (!summary || summary.analysisRunId !== run.id || summary.eventGroupId !== group.id) throw new Error('analysis-not-available')
    const sessionId = await deps.createFollowUpSession?.({ ...input, agentId: analysisWorkspacePolicy.agentId })
    if (!sessionId) throw new Error('analysis-follow-up-unavailable')
    return { agentId: 'crypto-market-analyst', sessionId, eventGroupId: group.id, analysisRunId: run.id }
  }

  return { listTimeline, getTimelineEntry, getAnalysisRun, getSummary, listPredictions, startFollowUp }
}

/**
 * 时间轴条目只来自已发布的摘要，所以「正在解析」在这里本来是空的——读者只能靠猜。
 *
 * 这条把还没发布的运行补进来：排队/运行中是 `running`，跑挂了（失败、输出不合法、取消）是
 * `failed`。它和发布行是同一次运行，`runKey` 相同——列表据此把两态认成同一行，发布那一刻
 * 就地变状态，条数不变。
 *
 * `safeTitle` 留空：状态词由界面文案表给，服务端不在这里印中文（发布行那句是历史遗留）。
 * `stale` / `superseded` 不补：那是记账状态，不是读者在看的那件事。
 */
const pendingRunStatuses: ReadonlySet<string> = new Set(['queued', 'running'])
const failedRunStatuses: ReadonlySet<string> = new Set(['failed', 'invalid-output', 'cancelled'])
const maximumUnpublishedEntries = marketAnalysisTimelineLimits.unpublishedItems

function unpublishedRunEntries(
  deps: { repository: Repository },
  groupFor: (eventGroupId: string) => { groupType: string | null; groupSubject: string | null },
  eventGroupId: string | undefined,
  represented: ReadonlySet<string>
): RendererTimelineEntry[] {
  const runs = deps.repository.records?.listRuns({ analysisKind: 'market', ...(eventGroupId === undefined ? {} : { eventGroupId }) }) ?? []
  return runs
    .filter(run => (pendingRunStatuses.has(run.status) || failedRunStatuses.has(run.status)) &&
      !represented.has(run.id))
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))
    .slice(0, maximumUnpublishedEntries)
    .map(run => {
      const group = groupFor(run.eventGroupId)
      return {
        id: `run:${run.id}`,
        eventGroupId: run.eventGroupId,
        analysisRunId: run.id,
        kind: run.analysisPhase === 'review' ? 'review' : 'analysis',
        status: pendingRunStatuses.has(run.status) ? 'running' : 'failed',
        runKey: run.id,
        failureCode: failedRunStatuses.has(run.status) ? run.failureCode ?? null : null,
        // 谁写的：作者列有值就按 roster 反查角色键；产品侧作者是 null；旧行没有这一列就不出现。
        ...(run.authorBotId === undefined
          ? {}
          : { authorRoleKey: run.authorBotId === null ? null : roleKeyOfDshBotId(run.authorBotId) ?? null }),
        // 排队那一刻就要出现在时间轴上：读者是按下按钮之后立刻去找它的。
        occurredAt: run.startedAt ?? run.queuedAt,
        summaryRef: null,
        safeTitle: '',
        safeExcerpt: null,
        direction: null,
        version: 1,
        triggerStatus: null,
        // 排队/失败的行同样按那次运行自己的模块取徽记；三态照样透传（缺席不写、null 写 null）。
        ...(displayModuleIdOf(run) === undefined ? {} : { moduleId: displayModuleIdOf(run) as ModuleSignalModuleId | null }),
        triggerKey: run.triggerKey,
        groupType: group.groupType,
        // 组没有主体名时退回触发那条新闻的标题：读者要知道这是哪条新闻在解析。
        groupSubject: group.groupSubject ?? triggerSubjectLabel(deps, run)
      } satisfies RendererTimelineEntry
    })
}

function triggerSubjectLabel(deps: { repository: Repository }, run: AnalysisRun): string | null {
  const snapshot = deps.repository.getSnapshot?.(run.snapshotId) as
    Readonly<{ trigger?: { factId: string }; facts?: readonly Readonly<{ factId: string; subjectLabel?: string }>[] }> | undefined
  if (!snapshot?.trigger) return null
  const fact = snapshot.facts?.find(candidate => candidate.factId === snapshot.trigger!.factId)
  return fact?.subjectLabel?.trim() || null
}

// The published conclusion lives in the immutable summary. Timeline nodes keep a
// stored excerpt for historical rows and for summaries that can no longer be
// read, so every renderer read restores the complete conclusion through the same
// summaryRef before falling back. `??` rather than `||` on purpose: an empty
// published assessment must stay empty instead of resurrecting a stored preview.
function readSummary(deps: { repository: Repository }, entry: TimelineEntry): AnalysisSummary | undefined {
  const summaryRef = entry.summaryRef
  if (!summaryRef || !deps.repository.getSummary) return undefined
  try {
    return deps.repository.getSummary(summaryRef)
  } catch {
    return undefined
  }
}

/**

/**
 * The decision that explains this entry's own run; a missing ledger or an unreadable run reads as
 * "nothing to say". Attributing the group's newest decision to every row is what made a reader's
 * 重新分析 row carry the staleness floor's wording.
 */
function readTriggerStatus(deps: { repository: Repository; timeZone: () => string }, entry: TimelineEntry): TriggerStatus | null {
  try {
    const run = entry.analysisRunId ? deps.repository.getRun(entry.analysisRunId) : undefined
    return projectTriggerStatus(deps.repository.listTriggerLedger?.(entry.eventGroupId), run, deps.timeZone())
  } catch {
    return null
  }
}

/**
 * The group a row belongs to; an unreadable group is "unknown", never an exception.
 *
 * The timeline is a read of published rows. A group that cannot be read (retention, a
 * half-migrated store) must not turn the whole list into a failure, so the two labels simply
 * go missing.
 */
function readGroup(deps: { repository: Repository }, eventGroupId: string): { groupType: string | null; groupSubject: string | null } {
  try {
    const group = deps.repository.getEventGroup(eventGroupId)
    return { groupType: group?.groupType ?? null, groupSubject: subjectFromMergeKey(group?.mergeKey) }
  } catch {
    return { groupType: null, groupSubject: null }
  }
}

/**
 * What a group is about, read from its merge key.
 *
 * `eventGroupMergeKey` joins the group type, the source kind, the domain, the subject and the
 * release bucket, and the bucket is always the last segment — so the subject is the one before it:
 * a news headline for a sentiment group, the series name for a macro one. A key of an older or
 * unknown shape yields null rather than a wrong subject; a caption naming the wrong event is worse
 * than no caption. A subject still saying `unknown` is a placeholder, not a name.
 */
export function subjectFromMergeKey(mergeKey: string | null | undefined): string | null {
  if (!mergeKey) return null
  const segments = mergeKey.split('|')
  if (segments.length < 5) return null
  const subject = segments[segments.length - 2]?.trim()
  if (!subject || subject.toLowerCase() === 'unknown') return null
  return subject.length > 80 ? `${subject.slice(0, 79)}…` : subject
}

function toTimelineEntry(entry: TimelineEntry, summary?: AnalysisSummary, triggerStatus: TriggerStatus | null = null, group: { groupType: string | null; groupSubject: string | null } = { groupType: null, groupSubject: null }, run?: AnalysisRun, triggerBasis?: TimelineTriggerBasis): RendererTimelineEntry {
  const { schemaVersion: _schemaVersion, ...safe } = entry
  const moduleId = displayModuleIdOf(run)
  // Structured summaries publish their verdict as `summary`; legacy rows keep the stored excerpt.
  // Entry-level rather than page-level: `listTimeline` may span several event groups.
  return {
    ...safe,
    // 同一次运行在「正在解析 → 已发布」之间用同一个键，行不换身份。
    runKey: entry.analysisRunId ?? `entry:${entry.id}`,
    failureCode: null,
    // 谁写的：发布行同样带上；旧行/产品侧作者是 null，界面写「这次没记录是谁写的」。
    ...(run?.authorBotId === undefined
      ? {}
      : { authorRoleKey: run.authorBotId === null ? null : roleKeyOfDshBotId(run.authorBotId) ?? null }),
    // 行里只放**正文第一句** + 方向芯片（用户 2026-12-07 11:3x）：四段小标题是详情里的分段，
    // 拼进行里会读成「过去 8 小时 这一拍动的是…」——小标题被当成了正文开头。
    // 四段本身仍按原样存在 `sessionNarrative` 里，详情读它。
    safeExcerpt: summary?.conclusion?.summary ?? summary?.eventAssessment ?? safe.safeExcerpt,
    // 四段自然话：与详情同一份 `sessionNarrative`，这里只挑非空段，顺序就是读者读的顺序。
    ...narrativeSectionsOf(summary),
    direction: (summary?.conclusion?.direction as TimelineEntry['direction']) ?? safe.direction ?? null,
    triggerStatus,
    // 触发依据：与详情同一函数同一份证据（老进程不带这一列时由渲染层回退到 triggerStatus.signalBasis）。
    ...(triggerBasis === undefined ? {} : { triggerBasis }),
    // `signal.<模块>.*` 的精确键补出模块——第二段是九模块闭集里的 id，不是前缀猜测。
    // 新行仍然以记录为准，闭集复用 `moduleSignalPolicy.modules`（经 `signalModuleIdOfTriggerKey`），
    // 不另抄一份名单；闭集外、非 `signal.*`、无键时保持原样（null/缺席）。
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(run?.triggerKey === undefined ? {} : { triggerKey: run.triggerKey }),
    groupType: group.groupType,
    groupSubject: group.groupSubject
  }
}

/**
 * 徽记来源的显示值：**只补显示，不写库、不回填**。
 *
 * 三种情况：记录里有值 → 原样（即使与键不一致，也以记录为准）；记录是 null/缺席 → 仅当触发键是
 * `signal.<模块>.*` 且那一段属于九模块闭集时取那一段（列落地之前写下的老行靠这一步才有徽记）；
 * 其余（`calendar.refresh`、`schedule.*`、`manual.*`、认不出的键）保持 null/缺席，由渲染层的
 * 非模块触发分支处理，认不出就是牛。
 */
function displayModuleIdOf(run: AnalysisRun | undefined): ModuleSignalModuleId | null | undefined {
  if (run === undefined) return undefined
  if (run.moduleId !== undefined && run.moduleId !== null) return run.moduleId
  // 窄测试替身（以及老载荷）可能没有 triggerKey：没有键就无从补，保持原样。
  const keyed = typeof run.triggerKey === 'string' ? signalModuleIdOfTriggerKey(run.triggerKey) : undefined
  return keyed === undefined ? run.moduleId : keyed
}

/**
 * 这一行自己的运行；没有运行或读不到时返回 `undefined`（徽记随之读成缺席）。
 *
 * 读不到是「这次不贴徽记」，不是错误：时间轴其余部分（正文、状态、时间）照常渲染。
 */
function runOf(deps: { repository: Repository }, entry: TimelineEntry): AnalysisRun | undefined {
  if (!entry.analysisRunId) return undefined
  try {
    return deps.repository.getRun(entry.analysisRunId)
  } catch {
    return undefined
  }
}

/**
 * Renders "what changed" for a run's snapshot.
 *
 * Snapshots frozen before the change record existed carry none, so it is derived
 * from the same event group's immutable predecessors. Returns null when the
 * snapshot itself cannot be read, so the reader falls back to the published
 * conclusion text instead of inventing a change.
 */
function changeViewFor(run: AnalysisRun, repository: Repository): RendererChangeView | null {
  const snapshot = repository.getSnapshot?.(run.snapshotId)
  if (!snapshot) return null
  const previous = repository.listSnapshots?.(run.eventGroupId) ?? []
  const resolved = withSnapshotChange(snapshot, previous)
  const change = resolved.change
  if (!change) return null
  return {
    facts: change.facts.map(fact => ({
      domain: String(fact.domain),
      subject: fact.subject ?? null,
      metric: fact.metric,
      unit: fact.unit ?? null,
      kind: fact.kind,
      previousValue: fact.previousValue ?? null,
      value: fact.value ?? null,
      // 事实自己的名字：日历观测的 subject 只是种类，没有它，那一行连「是哪一场发布」都说不出来
      // （渲染端会把这类行整行隐去）。有值才投，没有就保持缺席——空串会被当成名字印出去。
      ...(fact.subjectLabel ? { subjectLabel: fact.subjectLabel } : {})
    })),
    missingDomainsAdded: change.missingDomainsAdded.map(String),
    missingDomainsRemoved: change.missingDomainsRemoved.map(String),
    caveatsAdded: change.caveatsAdded.length,
    caveatsRemoved: change.caveatsRemoved.length,
    evidenceRefsAdded: change.evidenceRefsAdded.length,
    evidenceRefsRemoved: change.evidenceRefsRemoved.length
  }
}

