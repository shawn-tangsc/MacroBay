import type { DatabaseSync } from 'node:sqlite'

import type { JobRunRecord, JobRuntime } from '@platform/jobs'

import { macroCalendarTransportPolicy } from '@capabilities/event-watch/browser'
import type { MacroCalendarProviderId } from '@capabilities/event-watch/browser'
import type { MacroCalendarProviderProfileStore } from './macroCalendarProviderProfileStore'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import type { CalendarWebBackfillWorkLog } from '../contracts/calendarTaskPorts'
import type { MacroCalendarScheduleHealthService } from './macroCalendarScheduleHealthService'
import {
  createCalendarManualTickRuns, runReleaseValueBackfill,
  type ReleaseValueBackfillPolicy, type ReleaseValueBackfillReport
} from './macroCalendarManualTickRuns'
import { createZodiacHallWriter } from './zodiacHallIndex'
import { createWebEvidenceTicks, type WebEvidenceRunOutcome } from './macroCalendarWebEvidenceTicks'
import { auditInterpretationHall } from '@capabilities/event-watch/browser'
import { failCollectionStream, settleOfficialScheduleStream, type CalendarCollectionStreamLine } from './macroCalendarCollectionStreamLine'

type MacroCalendarManualRunResult =
  | { state: 'queued' }
  | { state: 'completed'; outcome: 'succeeded' | 'failed' }
  | { state: 'skipped'; failureCode: 'schedule-provider-unavailable' }
  | { state: 'failed'; failureCode: 'schedule-provider-unavailable' }

const macroCalendarManualCompletionObservationMarginMs = 5_000
const macroCalendarManualCompletionBudgetMs =
  macroCalendarTransportPolicy.requestTimeoutMs * macroCalendarTransportPolicy.maxAttempts +
  macroCalendarManualCompletionObservationMarginMs

export type MacroCalendarScheduleJobRuntime = {
  initialize: () => Promise<void>
  runProviderNow: (providerId: MacroCalendarProviderId) => Promise<MacroCalendarManualRunResult>
  /**
   * 手动跑**一拍**网上取证（用户 2026-12-15：殿上「事前补值」那颗测试按钮）。
   *
   * 与 10 分钟那一拍**同一个实现**（`webEvidenceTicks.run`）：一次派一条、次数与窗口上限照旧，
   * 不因为手动就多派。返回值只用于回执（派出去几条）。
   */
  runWebEvidenceNow: () => Promise<WebEvidenceRunOutcome>
  /**
   * 手动跑**一次**发布后值回补扫描（殿上「事后获取发布值或者结论」那颗）。
   *
   * 与采集作业末尾那一跳**同一个实现**（`runReleaseValueBackfill`，同一个次数上限与时间预算）。
   * 没接取数口（测试/无标准表）→ `undefined`，回执按「没有可派」处理，不伪造成一次空扫。
   */
  runReleaseValueBackfillNow: () => Promise<ReleaseValueBackfillReport | undefined>
  dispose: () => void
}

export const macroCalendarScheduleJobPolicy = {
  handlerId: `${CALENDAR_PRODUCT_ID}.refreshMacroCalendar`,
  intervalDefinitionId: `${CALENDAR_PRODUCT_ID}.refreshMacroCalendar.schedule`,
  eligibleProviders: {
    'macro-calendar-fed': 'macro-calendar-fed-schedule',
    'macro-calendar-bea': 'macro-calendar-bea-schedule'
  },
  scheduleIntervalMs: 6 * 60 * 60 * 1_000,
  /**
   * **丑牛的网上取证单独一拍**（Chief 2026-12-11）：共识/官网补录与时间补齐原先挂在上面那轮
   * 6 小时作业里、一拍只派一条，于是「重试时长表」（共识前 12h 每 2h、之后每 1h；时刻每小时）
   * 根本走不到。取证不读采集结果、也不写值的终态，所以它有自己的定义与节拍。
   */
  webEvidenceHandlerId: `${CALENDAR_PRODUCT_ID}.refreshMacroCalendar.webEvidence`,
  webEvidenceIntervalDefinitionId: `${CALENDAR_PRODUCT_ID}.refreshMacroCalendar.webEvidence.schedule`,
  webEvidenceIntervalMs: 10 * 60 * 1_000,
  jobDefinitionTimeoutMs: 2 * 60 * 1_000,
  manualCompletionObservationMarginMs: macroCalendarManualCompletionObservationMarginMs,
  manualCompletionBudgetMs: macroCalendarManualCompletionBudgetMs,
  manualCompletionPollIntervalMs: 100,
  /** 补值扫描：轮次上限 + 整体时间预算（作业上限 2 分钟，扫描不许吃掉采集的份额）。 */
  releaseValueBackfillMaximumReads: 20,
  releaseValueBackfillBudgetMs: 30 * 1_000,
  jobRetryPolicy: { maxAttempts: 1, backoff: 'none', baseDelayMs: 0, maxDelayMs: 0 }
} as const

const safeJobFailureMessage = 'Macro calendar schedule run failed.'
/**
 * 运行行允许出现的字段，**从平台类型派生**，不是手抄一份名单。
 *
 * 今晚平台给运行行加了 `result`，这份名单没跟上，于是「多一个字段」被判成非法，一次正常的运行
 * 被记成 `schedule-provider-unavailable`：平台加字段是对的，错的是消费方靠人记得同步。
 * `satisfies` 之后，平台再给运行行加字段，这里当场编译不过——漂移变成不可表达，而不是运行期
 * 变成一个假的“运行失败”。
 */
const jobRecordFields = {
  id: true, definitionId: true, handlerId: true, owner: true, capabilityId: true, title: true,
  status: true, trigger: true, payload: true, concurrencyKey: true, attempt: true, maxAttempts: true,
  createdAt: true, startedAt: true, completedAt: true, lastError: true, progress: true, result: true,
  logs: true
} satisfies Record<keyof JobRunRecord, true>

export type MacroCalendarScheduleJobRuntimePorts = Readonly<{
  createWebMetadataWorkLog: (database: DatabaseSync) => CalendarWebBackfillWorkLog
  beginCollectionStream: (sourceId: string) => CalendarCollectionStreamLine
}>

export function createMacroCalendarScheduleJobRuntime(deps: {
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule' | 'enqueueStartup' | 'enqueueDefinition' | 'getRun'>
  profiles: Pick<MacroCalendarProviderProfileStore, 'list'>
  health: Pick<MacroCalendarScheduleHealthService, 'collectAndUpdateHealth'>
  /**
   * 发布后补值扫描的取数口（惰性给：`readActual` 在真正取数时才碰 FRED 的凭据）。
   * 不传就不扫——测试与没有标准表的场合不需要它。
   */
  releaseValues?: Readonly<{
    database: DatabaseSync
    readActual: (metricKey: string, periodKey: string) => Promise<string | undefined>
  }>
  /**
   * **网上回补的调度口**（用户 2026-12-07；Chief 2026-12-07 交给日历侧）：采集成功后跑一个 tick——
   * 扫描入队、收尾超期、派一条给分析师。装配处没接分析师时**整个不跑**（不是每次静默失败）。
   */
  webBackfill?: Readonly<{
    database: DatabaseSync
    askAnalyst: import('./marketCalendarWebBackfillDispatch').WebBackfillAnalyst
    /** 小弟实体：派前 ensure、跑完 settle（与时间补齐那一侧同一只）。 */
    members?: import('./oxDivisionMemberStore').OxDivisionMemberStore
    timeoutMs?: number
  }> & import('./marketCalendarWebBackfillDispatch').WebBackfillPushDeps
  /**
   * **时间补齐的调度口**（用户 2026-12-10 第③句，Chief「先接 B 的作业」）：与值回补同一个 tick 形状，
   * 只补日期型事件的公布时刻。没接线就整个不跑——不静默失败、也不把每一行记成「查不到」。
   */
  /** 殿读的那个库的写点（W7 取证 / 时间补齐的行都写它）。 */
  workLogWrites?: CalendarWebBackfillWorkLog
  webMetadata?: Readonly<{
    database: DatabaseSync
    store: import('./macroCalendarReleaseTimeOverrideStore').MacroCalendarReleaseTimeOverrideStore
    askAnalyst: import('./marketCalendarWebMetadataTick').WebMetadataAnalyst
    /** 小弟实体：**主进程那份**由装配根交进来（同一文件两个缓存会互相盖掉，见 `calendarJobs`）。 */
    members?: import('./oxDivisionMemberStore').OxDivisionMemberStore
    timeoutMs?: number
  }>
  /**
   * **「写对了但没人读」自检**（Chief 2026-12-11）：解读表在日历库、殿行在分析库。
   * 两个句柄都由装配处注入（这里不按路径开库）；缺省＝没接线，跳过。
   */
  interpretationAudit?: Readonly<{ calendarDatabase: DatabaseSync; hallDatabase: DatabaseSync }>
  /** 主进程日志出口（`console.warn` 进不了 `app.log`，今晚已经踩过一次）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}, ports: MacroCalendarScheduleJobRuntimePorts): MacroCalendarScheduleJobRuntime {
  let disposed = false
  /**
   * 殿写入器建一次（殿表就在这本日历库里）：补时刻的每一次尝试都要在殿上留一行，重试各一行。
   * 建在这里而不是每拍 new 一个：`createZodiacHall` 会缓存建表状态，每拍新建等于每拍查一次 schema。
   */
  const webMetadataHall = deps.webMetadata === undefined ? undefined : createZodiacHallWriter(deps.webMetadata.database)
  /**
   * 殿页面读的是工作日志（`agent_hall_work_log`），与上面那张薄索引不是一张表：两处都要有这一行，
   * 否则「殿上看得见」只对一半（索引里有、feed 里没有）。
   */
  /**
   * W7/W8 都要写**殿读的那个库**（分析库）。2026-12-11 真机：这里按日历库自建，殿里一行都读不到
   * （与 W8 同一个错）。装配处把 `marketAnalysisRuntime...workLogWrites` 交进来；没交才退回自建。
   */
  const webMetadataWorkLog = deps.workLogWrites ?? (deps.webMetadata === undefined ? undefined
    : ports.createWebMetadataWorkLog(deps.webMetadata.database))
  /**
   * **小弟实体**（Chief 2026-12-10 最后一处接线）：取证作业派单前 ensure/claim、跑完 settle。
   * **不在这一层建**：`bootstrap` 已经按同一个文件建了一份给只读 IPC，这里再建一份就是两个缓存
   * 盖同一个文件（谁后写谁赢），所以由装配处把那一份交进来。队列只管「还缺什么、下次何时」。
   */
  const webMetadataMembers = deps.webMetadata?.members
  /** 两条取证 tick 的空转心跳（每小时一行）：证明「它在跑、只是没活可干」，与「没跑」分开。 */
  let lastIdleLoggedMs = 0
  /** 同一条拍子上跑「解读 vs 殿行」自检：每小时至多一次，不新开定时器。 */
  let lastInterpretationAuditMs = 0
  /** 取证两拍：独立作业按 10 分钟节拍调用（采集那一轮只管采集与值回补）。 */
  const webEvidenceTicks = createWebEvidenceTicks({
    ...(deps.webBackfill === undefined ? {} : { webBackfill: deps.webBackfill }),
    ...(deps.webMetadata === undefined ? {} : { webMetadata: deps.webMetadata }),
    ...(webMetadataHall === undefined ? {} : { hall: webMetadataHall }),
    ...(webMetadataWorkLog === undefined ? {} : { workLog: webMetadataWorkLog }),
    ...(webMetadataMembers === undefined ? {} : { members: webMetadataMembers }),
    ...(deps.log === undefined ? {} : { log: deps.log })
  })

  deps.jobRuntime.registerHandler(macroCalendarScheduleJobPolicy.handlerId, async (payload, context) => {
    /**
     * **诊断一行，不改判定**：18 次失败每次只用 88–243ms，而真发一次请求要 321–1476ms——
     * 说明采集在联网之前就判了失败。真库副本上「传一个已 abort 的 signal」能精确复现同样的形状
     * （两个源都 failed、3ms、`network-request-failed`），所以最可能是作业交过来的 signal 已经中止。
     * 这里只记录它进来时的状态与原因（超时 / 取消 / 关机），下一次运行就能定死是哪一种。
     */
    deps.log?.('warn', 'macro-calendar.schedule.handler-signal', { runId: context.jobRunId,
      aborted: context.signal.aborted, reason: String((context.signal as { reason?: unknown }).reason ?? 'none'),
      payloadKeys: isPlainRecord(payload) ? Object.keys(payload) : [] })
    const descriptors = await selectDescriptors(deps.profiles, payload)
    if (!descriptors) throw new Error(safeJobFailureMessage)

    // `lastError` 是**唯一被持久化的现场**：只写一句通用文案，等于事后没有任何线索。
    // 所以把「哪个 descriptor、什么 failureCode」带进错误消息里。
    const failures: string[] = []
    for (const descriptorId of descriptors) {
      const sourceId = providerForDescriptor(descriptorId)
      const stream = sourceId === undefined ? undefined : ports.beginCollectionStream(sourceId)
      try {
        const result = await deps.health.collectAndUpdateHealth({
          descriptorId, runId: context.jobRunId, detectedAt: new Date().toISOString(), signal: context.signal
        })
        if (!isSuccessfulHealth(result, descriptorId)) failures.push(`${descriptorId}/${failureCodeOf(result)}`)
        settleOfficialScheduleStream(stream, result)
      } catch (error) {
        failCollectionStream(stream, error)
        failures.push(`${descriptorId}/${error instanceof Error ? error.message : 'threw'}`)
      }
    }
    // 补值扫描排在**采集与健康记录之后**：一轮采集失败时不动它——采集失败多半是网络或源不可用，
    // 这时去问 FRED，读失败会被扫描当成「这一期没值」，把行写成 `missing` 终态，
    // 等于用一次断网伪造「来源没给」。留下来给下一轮。
    if (deps.releaseValues && failures.length === 0) {
      await runReleaseValueBackfill(deps.releaseValues, context.signal, releaseValuePolicy, deps.log)
    }
    /**
     * 「解读 ready 条数」与「殿里 interpretation:* 行数」不一致时记一行 `MI_WORK_LOG_MISMATCH`——
     * 挂在既有的这条拍子上、每小时一次（不新开定时器）；只报告，不改数据、不做门禁。
     */
    if (deps.interpretationAudit !== undefined
      && Date.now() - lastInterpretationAuditMs > 60 * 60 * 1_000) {
      lastInterpretationAuditMs = Date.now()
      auditInterpretationHall({
        calendarDatabase: deps.interpretationAudit.calendarDatabase,
        hallDatabase: deps.interpretationAudit.hallDatabase,
        ...(deps.log === undefined ? {} : { log: deps.log })
      })
    }
    if (failures.length > 0) throw new Error(`${safeJobFailureMessage} ${failures.join(', ')}`)
  })

  deps.jobRuntime.registerHandler(macroCalendarScheduleJobPolicy.webEvidenceHandlerId,
    async (_payload, context) => { await webEvidenceTicks.run(context.signal) })

  /** 值回补的预算与次数上限：一处定义，自动那一跳与手动那颗按钮共用同一份。 */
  const releaseValuePolicy: ReleaseValueBackfillPolicy = {
    maximumReads: macroCalendarScheduleJobPolicy.releaseValueBackfillMaximumReads,
    budgetMs: macroCalendarScheduleJobPolicy.releaseValueBackfillBudgetMs
  }
  /** 两条手动入口（殿上测试按钮）：跑的是同一拍，只是「谁在什么时候喊」不同。 */
  const manualTickRuns = createCalendarManualTickRuns({
    isDisposed: () => disposed,
    webEvidence: webEvidenceTicks,
    ...(deps.releaseValues === undefined ? {} : { releaseValues: deps.releaseValues }),
    policy: releaseValuePolicy,
    ...(deps.log === undefined ? {} : { log: deps.log })
  })

  return {
    async initialize() {
      if (disposed) return
      let descriptors: readonly string[] | undefined
      try {
        descriptors = await enabledDescriptors(deps.profiles)
      } catch {
        return
      }
      if (!descriptors?.length) {
        deps.jobRuntime.removeSchedule(macroCalendarScheduleJobPolicy.intervalDefinitionId)
        deps.jobRuntime.removeSchedule(macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId)
        return
      }
      deps.jobRuntime.setSchedule(intervalDefinition())
      // 取证是独立一拍（10 分钟），与采集那一轮无关；关掉日历时两个定义都要撤。
      deps.jobRuntime.setSchedule(webEvidenceIntervalDefinition())
      try {
        const run = await deps.jobRuntime.enqueueDefinition(startupDefinition())
        if (!validateJobRun(run, { definitionId: macroCalendarScheduleJobPolicy.intervalDefinitionId, triggerKind: 'startup' })) return
      } catch {
        return
      }
    },
    async runProviderNow(providerId) {
      if (disposed || !descriptorFor(providerId)) return skipped()
      try {
        if (!await enabledDescriptorFor(deps.profiles, providerId)) return skipped()
        const run = await deps.jobRuntime.enqueueDefinition(manualDefinition(providerId))
        if (!validateJobRun(run, { definitionId: manualDefinitionId(providerId), triggerKind: 'manual', providerId, status: 'queued' })) return failed()
        return await observeRun(run.id, providerId, deps.jobRuntime.getRun)
      } catch {
        return failed()
      }
    },
    runWebEvidenceNow: manualTickRuns.runWebEvidenceNow,
    runReleaseValueBackfillNow: manualTickRuns.runReleaseValueBackfillNow,
    dispose() {
      disposed = true
      deps.jobRuntime.removeSchedule(macroCalendarScheduleJobPolicy.intervalDefinitionId)
      deps.jobRuntime.removeSchedule(macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId)
    }
  }
}

async function observeRun(
  runId: string,
  providerId: MacroCalendarProviderId,
  getRun: (runId: string) => JobRunRecord | undefined
): Promise<MacroCalendarManualRunResult> {
  const deadline = Date.now() + macroCalendarScheduleJobPolicy.manualCompletionBudgetMs
  while (true) {
    let observed: JobRunRecord | undefined
    try {
      observed = getRun(runId)
    } catch {
      return failed()
    }
    const status = validateJobRun(observed, {
      definitionId: manualDefinitionId(providerId), triggerKind: 'manual', providerId, runId
    })
    if (!status) return failed()
    if (status === 'completed') return { state: 'completed', outcome: 'succeeded' }
    if (status === 'failed' || status === 'cancelled') return { state: 'completed', outcome: 'failed' }
    const remaining = deadline - Date.now()
    if (remaining <= 0) return { state: 'queued' }
    await delay(Math.min(macroCalendarScheduleJobPolicy.manualCompletionPollIntervalMs, remaining))
  }
}

function startupDefinition() {
  return definition(macroCalendarScheduleJobPolicy.intervalDefinitionId, { kind: 'startup' }, {})
}

function intervalDefinition() {
  return definition(macroCalendarScheduleJobPolicy.intervalDefinitionId, {
    kind: 'interval', intervalMs: macroCalendarScheduleJobPolicy.scheduleIntervalMs, anchor: 'lastComplete'
  }, {})
}

function webEvidenceIntervalDefinition() {
  return definition(macroCalendarScheduleJobPolicy.webEvidenceIntervalDefinitionId, {
    kind: 'interval', intervalMs: macroCalendarScheduleJobPolicy.webEvidenceIntervalMs, anchor: 'lastComplete'
  }, {}, macroCalendarScheduleJobPolicy.webEvidenceHandlerId)
}

function manualDefinition(providerId: MacroCalendarProviderId) {
  return definition(manualDefinitionId(providerId), { kind: 'manual' }, { providerId })
}

function manualDefinitionId(providerId: MacroCalendarProviderId): string {
  return `${macroCalendarScheduleJobPolicy.handlerId}.manual.${providerId}`
}

function definition(
  id: string,
  trigger: { kind: 'startup' } | { kind: 'manual' } | { kind: 'interval'; intervalMs: number; anchor: 'lastComplete' },
  payload: object,
  /** 取证那一拍有自己的 handler 与并发键：两个定义落到同一个 handler 会按 payload 分不清。 */
  handlerId: string = macroCalendarScheduleJobPolicy.handlerId
) {
  return {
    id,
    owner: 'capability' as const,
    capabilityId: 'event-watch',
    handlerId,
    title: 'Refresh macro calendar schedules',
    audience: 'user' as const,
    trigger,
    payload,
    concurrencyKey: handlerId,
    timeoutMs: macroCalendarScheduleJobPolicy.jobDefinitionTimeoutMs,
    retryPolicy: macroCalendarScheduleJobPolicy.jobRetryPolicy
  }
}

async function enabledDescriptors(profiles: Pick<MacroCalendarProviderProfileStore, 'list'>): Promise<readonly string[] | undefined> {
  const values = await profiles.list()
  if (!Array.isArray(values)) return undefined
  const descriptors: string[] = []
  for (const profile of values) {
    if (!isPlainRecord(profile) || typeof profile.providerId !== 'string' || typeof profile.enabled !== 'boolean') return undefined
    if (!profile.enabled) continue
    // The profile list also carries providers this job does not own (the market calendar's own
    // providers). Skipping them keeps one unknown id from cancelling the Fed/BEA schedule that
    // the reader just switched on.
    const descriptor = descriptorFor(profile.providerId)
    if (!descriptor) continue
    descriptors.push(descriptor)
  }
  return descriptors
}

async function enabledDescriptorFor(profiles: Pick<MacroCalendarProviderProfileStore, 'list'>, providerId: unknown): Promise<string | undefined> {
  const descriptorId = descriptorFor(providerId)
  if (!descriptorId) return undefined
  const values = await profiles.list()
  if (!Array.isArray(values)) return undefined
  const matches = values.filter((profile) => isPlainRecord(profile) && profile.providerId === providerId && profile.enabled === true)
  return matches.length === 1 ? descriptorId : undefined
}

async function selectDescriptors(
  profiles: Pick<MacroCalendarProviderProfileStore, 'list'>,
  payload: unknown
): Promise<readonly string[] | undefined> {
  if (isExactPayload(payload, ['providerId'])) return enabledDescriptorFor(profiles, payload.providerId).then((descriptor) => descriptor ? [descriptor] : undefined)
  if (!isExactPayload(payload, [])) return undefined
  return enabledDescriptors(profiles)
}

function failureCodeOf(value: unknown): string {
  return isPlainRecord(value) && typeof value.failureCode === 'string' ? value.failureCode : 'unknown'
}

function isSuccessfulHealth(value: unknown, descriptorId: string): boolean {
  if (!isPlainRecord(value) || !hasExactFields(value, ['providerId', 'descriptorId', 'state', 'healthStatus', 'consecutiveFailures'])) return false
  return value.providerId === providerForDescriptor(descriptorId) && value.descriptorId === descriptorId && value.state === 'updated' && value.healthStatus === 'healthy' && value.consecutiveFailures === 0
}

function providerForDescriptor(descriptorId: string): string | undefined {
  return Object.entries(macroCalendarScheduleJobPolicy.eligibleProviders).find(([, value]) => value === descriptorId)?.[0]
}

function validateJobRun(
  value: unknown,
  expected: { definitionId: string; triggerKind: 'startup' | 'manual'; providerId?: MacroCalendarProviderId; runId?: string; status?: 'queued' }
): JobRunRecord['status'] | undefined {
  try {
    if (!isPlainRecord(value) || !hasKnownFields(value) || !hasRequiredFields(value)) return undefined
    const record = value as Record<string, unknown>
    if (typeof record.id !== 'string' || record.id.trim().length === 0 || (expected.runId && record.id !== expected.runId)) return undefined
    if (record.definitionId !== expected.definitionId || record.handlerId !== macroCalendarScheduleJobPolicy.handlerId || record.owner !== 'capability' || record.capabilityId !== 'event-watch' || record.title !== 'Refresh macro calendar schedules') return undefined
    if (expected.status && record.status !== expected.status) return undefined
    if (!['queued', 'running', 'completed', 'failed', 'cancelled'].includes(record.status as string)) return undefined
    if (!isExactPayload(record.trigger, [{ kind: expected.triggerKind }])) return undefined
    if (expected.triggerKind === 'manual') {
      if (!isExactPayload(record.payload, ['providerId']) || record.payload.providerId !== expected.providerId) return undefined
    } else if (!isExactPayload(record.payload, [])) return undefined
    if (record.concurrencyKey !== macroCalendarScheduleJobPolicy.handlerId || !isSafePositiveInteger(record.attempt) || !isSafePositiveInteger(record.maxAttempts) || record.maxAttempts !== 1 || typeof record.createdAt !== 'string' || !isCanonicalTimestamp(record.createdAt) || !Array.isArray(record.logs)) return undefined
    if (!isOptionalTimestamp(record.startedAt) || !isOptionalTimestamp(record.completedAt) || !isOptionalString(record.lastError) || !isOptionalProgress(record.progress)) return undefined
    if ((record.status === 'running' && !isCanonicalTimestamp(record.startedAt as string)) || (['completed', 'failed', 'cancelled'].includes(record.status as string) && !isCanonicalTimestamp(record.completedAt as string))) return undefined
    return record.status as JobRunRecord['status']
  } catch {
    return undefined
  }
}

function hasKnownFields(value: Record<string, unknown>): boolean {
  try {
    const names = Object.getOwnPropertyNames(value)
    return names.every((name) => Object.hasOwn(jobRecordFields, name)) && Object.getOwnPropertySymbols(value).length === 0 && names.every((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name)
      return Boolean(descriptor && 'value' in descriptor)
    })
  } catch {
    return false
  }
}

function hasRequiredFields(value: Record<string, unknown>): boolean {
  try {
    return ['id', 'definitionId', 'handlerId', 'owner', 'capabilityId', 'title', 'status', 'trigger', 'payload', 'concurrencyKey', 'attempt', 'maxAttempts', 'createdAt', 'logs'].every((field) => Object.hasOwn(value, field))
  } catch {
    return false
  }
}

function isExactPayload(value: unknown, expected: readonly string[] | readonly [{ kind: string }]): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false
  if (expected.length === 1 && typeof expected[0] !== 'string') return hasExactFields(value, ['kind']) && value.kind === expected[0].kind
  return hasExactFields(value, expected as readonly string[])
}

function hasExactFields(value: Record<string, unknown>, expected: readonly string[]): boolean {
  try {
    const names = Object.getOwnPropertyNames(value)
    return names.length === expected.length && expected.every((name) => Object.hasOwn(value, name)) && Object.getOwnPropertySymbols(value).length === 0 && names.every((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name)
      return Boolean(descriptor && 'value' in descriptor)
    })
  } catch {
    return false
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  try {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
  } catch {
    return false
  }
}

function isSafePositiveInteger(value: unknown): boolean { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 }
function isOptionalString(value: unknown): boolean { return value === undefined || typeof value === 'string' }
function isOptionalTimestamp(value: unknown): boolean { return value === undefined || (typeof value === 'string' && isCanonicalTimestamp(value)) }
function isOptionalProgress(value: unknown): boolean {
  try {
    return value === undefined || (isPlainRecord(value) && Object.getOwnPropertyNames(value).every((name) => name === 'current' || name === 'total' || name === 'message'))
  } catch {
    return false
  }
}
function isCanonicalTimestamp(value: string): boolean { return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value }
function descriptorFor(providerId: unknown): 'macro-calendar-fed-schedule' | 'macro-calendar-bea-schedule' | undefined {
  return providerId === 'macro-calendar-fed' || providerId === 'macro-calendar-bea' ? macroCalendarScheduleJobPolicy.eligibleProviders[providerId] : undefined
}
function skipped(): Extract<MacroCalendarManualRunResult, { state: 'skipped' }> { return { state: 'skipped', failureCode: 'schedule-provider-unavailable' } }
function failed(): Extract<MacroCalendarManualRunResult, { state: 'failed' }> { return { state: 'failed', failureCode: 'schedule-provider-unavailable' } }
function delay(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)) }
