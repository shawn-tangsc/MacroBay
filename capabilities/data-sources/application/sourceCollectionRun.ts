/**
 * 采集一次来源的通用执行器：抓取、解析、写原始记录、检查点与计数。
 *
 * 能力层不认识任何具体源项或适配器：源定义、适配器、配置读口与「新条目落盘后要排的下游作业」
 * 全部由调用方注入（端口化）。产品/能力包只做绑定，判据与数字只在这里算一次。
 */
import type {
  IntelligenceSourceAdapter,
  IntelligenceSourceCollectInput,
  IntelligenceSourcePartialFailure
} from '../adapters/sourceAdapter'
import { IntelligenceSourceFetchError } from '../adapters/intelligenceHttpFetch'
import type { MetricFetchTarget } from '../adapters/resolveMetricFetchTargets'
import type { AppendRawRecordInput } from '../schema/intelligenceRecord'
import type { IntelligenceSourceDefinition, IntelligenceSourceProfile } from '../schema/intelligenceSource'
import { buildSourceCollectionCheckpoint, formatSourceCheckpointPreview } from './intelligenceSourceCheckpoint'
import type { SourceItemReader } from './sourceRegistryPorts'
import { isDefillamaStablecoinRetiredPath } from './sourceRetirementPolicy'
import { resolveAndValidateRuntimeConfig } from './sourceRuntimeConfig'

/**
 * 一次采集的计数（用户 2026-11-07 要求：采集跑完必须留下可查的数字）。
 *
 * 为什么需要它：以前采集「完成」时 `result_json` 是空的，于是「今天真的没有新文章」和
 * 「抓到了但一条没写进去」在运行记录里长得**一模一样**——这种事一旦发生就没法自证。
 *
 * 五个数各答一个问题：
 * - `httpCalls` / `fetchedBytes`：**抓**——发了几次请求、正文多少字节（0 字节＝抓住了但正文是空的，
 *   和「抓不到」不是一回事：后者会带 `reasonCode` 且抛错路径把两个数留在抛出那一刻）；
 * - `parsed`：**解析**——从正文里认出几条条目（含已经在库里的）；
 * - `appended`：**新增**——真正写进原始记录的新条目；
 * - `duplicates`：**重复**——认出来但被去重键挡掉的条目。`parsed = appended + duplicates`。
 *
 * 失败时四个数为 0 并带 `reasonCode`，所以「成功但 0 条新」与「失败」在运行记录里必然不同。
 */
export type SourceCollectionCounts = Readonly<{
  httpCalls: number
  fetchedBytes: number
  parsed: number
  appended: number
  duplicates: number
}>

export const EMPTY_SOURCE_COLLECTION_COUNTS: SourceCollectionCounts = Object.freeze({
  httpCalls: 0,
  fetchedBytes: 0,
  parsed: 0,
  appended: 0,
  duplicates: 0
})

export type SourceCollectionResult = Readonly<{
  queuedJobs: string[]
  counts: SourceCollectionCounts
  /**
   * 没采成的原因：`not-ready`（配置不齐）/ `collect-failed`（抓取或解析抛错）/
   * `partial-failure`（本轮有产出，但部分账号/文章失败，已写库的照常入队）。
   */
  reasonCode?: 'not-ready' | 'collect-failed' | 'partial-failure'
  reason?: string
  /** 部分失败的失败单元摘要（同时并入源健康与运行结果）。 */
  partialFailure?: IntelligenceSourcePartialFailure
  /** 有请求但零解析是正常空轮（由适配器显式声明），作业层不得记成 `collect.empty`。 */
  emptyIsNormal?: boolean
  /** 抓取层带回来的排障信息（状态码、实际 URL、应答头、首段正文）。只进作业日志，不进界面。 */
  diagnostic?: string
}>

/** 采集要给外部留的两件事：成功/失败各记一次；以及新条目要排哪个下游作业。 */
export type SourceCollectionDeps = Readonly<{
  /** 源项定义读取（由产品/能力包注入）。 */
  resolveDefinition: (sourceId: string) => IntelligenceSourceDefinition | undefined
  /** 采集适配器读取（由产品/能力包注入）。 */
  getAdapter: (sourceId: string) => IntelligenceSourceAdapter | undefined
  /** 运行时配置需要的站点/源项读口。 */
  sourceItems: SourceItemReader
  /** 新条目真的落盘时要排的下游作业 id（由产品/能力包声明）。 */
  queuedJobsForNewItems: readonly string[]
  resolveProfile: (sourceId: string) => Promise<IntelligenceSourceProfile>
  /** 本地夹具路径（测试与回放用）；不给就走真实抓取。 */
  fixtureRecords?: (sourceId: string, runId: string, text: string, parserVersion: string) => AppendRawRecordInput[]
  /** 源去重键是否已经落过库（选填）：给需要先筛「未见条目」再取详情的适配器。 */
  hasRawRecord?: (sourceId: string, sourceDedupeKey: string) => boolean
  /** 写一条原始记录；返回 false 表示被去重键挡住。 */
  appendRawRecord: (input: AppendRawRecordInput) => unknown
  /** 同去重键的原地刷新写（仅当适配器返回的记录带 `refreshExisting` 时使用）。 */
  replaceRawRecord?: (input: AppendRawRecordInput) => unknown
  /** 已落库记录的去重键 → parserVersion，供适配器判断旧 payload 是否需要刷新。 */
  existingRawRecordParserVersion?: (sourceId: string, sourceDedupeKey: string) => string | undefined
  /** 本来源已落库记录的最小引用（去重键 + parserVersion），供旧 payload 回填兜底。 */
  listExistingRawRecords?: (sourceId: string) => readonly Readonly<{ sourceDedupeKey: string; parserVersion?: string }>[]
  recordSuccess: (sourceId: string, checkpoint: Record<string, unknown> | undefined, summary: string) => Promise<void>
  recordFailure: (sourceId: string, reason: string) => Promise<void>
  /** 部分失败：保留本轮成功写入的检查点，但把源标记为失败并记录失败单元。 */
  recordPartialFailure?: (
    sourceId: string,
    checkpoint: Record<string, unknown> | undefined,
    summary: string,
    message: string
  ) => Promise<void>
  fetchText?: (url: string, sourceId: string) => Promise<string>
  fetchMetricTarget?: (target: MetricFetchTarget, sourceId: string) => Promise<string>
}>

/**
 * 采集一次来源，并把四个数带回来。**这是采集链上唯一算数字的地方**——
 * 页面/运行日志只读它，不再各自去猜「这次到底抓没抓到」。
 */
export async function collectSourceOnce(
  deps: SourceCollectionDeps,
  input: Readonly<{ sourceId: string; runId: string; fixtureText?: string }>
): Promise<SourceCollectionResult> {
  const { sourceId, runId, fixtureText } = input
  if (isDefillamaStablecoinRetiredPath(sourceId)) {
    return { queuedJobs: [], counts: EMPTY_SOURCE_COLLECTION_COUNTS }
  }
  const definition: IntelligenceSourceDefinition | undefined = deps.resolveDefinition(sourceId)
  if (!definition) throw new Error(`Unknown intelligence source "${sourceId}".`)

  const profile = await deps.resolveProfile(sourceId)
  const { config, issues } = resolveAndValidateRuntimeConfig({
    definition,
    profile,
    hasCredential: Boolean(profile.credentialRef)
  }, deps.sourceItems)
  if (issues.length > 0) {
    const reason = issues[0]?.message ?? 'Source is not ready to run.'
    await deps.recordFailure(sourceId, reason)
    return {
      queuedJobs: [],
      counts: EMPTY_SOURCE_COLLECTION_COUNTS,
      reasonCode: 'not-ready',
      reason
    }
  }

  const adapter = deps.getAdapter(sourceId)
  if (!adapter) throw new Error(`No adapter registered for "${sourceId}".`)

  // 抓取这一环的数字从**适配器实际发出的请求**里数，不是在事后猜：
  // 抓住了但正文是空的（0 字节）与压根没抓到（抛错）必须能分开。
  let httpCalls = 0
  let fetchedBytes = 0
  try {
    const collectInput: IntelligenceSourceCollectInput = {
      config,
      runId,
      fetchText: async (url) => {
        if (!deps.fetchText) {
          throw new Error('HTTP fetch is not configured for intelligence collection.')
        }
        const body = await deps.fetchText(url, sourceId)
        httpCalls += 1
        // 真字节：这里以前数 `body.length`（字符数），日志却写 byte(s)，排障时把 30562 当成了字节。
        fetchedBytes += Buffer.byteLength(body, 'utf8')
        return body
      },
      fetchMetricTarget: deps.fetchMetricTarget
        ? async (target, sid) => deps.fetchMetricTarget!(target, sid ?? sourceId)
        : undefined,
      isKnownDuplicate: (sourceDedupeKey) => deps.hasRawRecord?.(sourceId, sourceDedupeKey) === true,
      ...(deps.existingRawRecordParserVersion === undefined
        ? {}
        : {
            existingRecordParserVersion: (sourceDedupeKey: string) =>
              deps.existingRawRecordParserVersion?.(sourceId, sourceDedupeKey)
          }),
      ...(deps.listExistingRawRecords === undefined
        ? {}
        : { existingRecords: () => deps.listExistingRawRecords?.(sourceId) ?? [] })
    }
    let rawInputs: AppendRawRecordInput[]
    let partialFailure: IntelligenceSourcePartialFailure | undefined
    let emptyIsNormal = false
    if (fixtureText && deps.fixtureRecords) {
      rawInputs = deps.fixtureRecords(sourceId, runId, fixtureText, adapter.parserVersion)
    } else if (adapter.collectDetailed !== undefined) {
      const outcome = await adapter.collectDetailed(collectInput)
      rawInputs = outcome.records
      partialFailure = outcome.partialFailure
      emptyIsNormal = outcome.emptyIsNormal === true
    } else {
      rawInputs = await adapter.collect(collectInput)
    }

    let appended = 0
    /** 真的写进库的那几条：`lastPublishedAt` 只从它们算（去重挡掉的旧条目不算「新条目」）。 */
    const newInputs: typeof rawInputs = []
    for (const rawInput of rawInputs) {
      const written = rawInput.refreshExisting === true && deps.replaceRawRecord !== undefined
        ? deps.replaceRawRecord(rawInput)
        : deps.appendRawRecord(rawInput)
      if (written) {
        appended += 1
        newInputs.push(rawInput)
      }
    }

    const checkpoint = buildSourceCollectionCheckpoint({
      rawInputs,
      newInputs,
      parserVersion: adapter.parserVersion,
      appended
    })
    const counts: SourceCollectionCounts = Object.freeze({
      httpCalls,
      fetchedBytes,
      parsed: rawInputs.length,
      appended,
      // 认出来但没写进去的就是重复：两者相加必须等于解析数，不留给下一个人去算。
      duplicates: rawInputs.length - appended
    })
    if (partialFailure !== undefined) {
      const summary = formatSourceCheckpointPreview(checkpoint)
      if (deps.recordPartialFailure !== undefined) {
        await deps.recordPartialFailure(sourceId, checkpoint, summary, partialFailure.message)
      } else {
        await deps.recordFailure(sourceId, partialFailure.message)
      }
      return {
        queuedJobs: appended > 0 ? [...deps.queuedJobsForNewItems] : [],
        counts,
        reasonCode: 'partial-failure',
        reason: partialFailure.message,
        partialFailure
      }
    }
    await deps.recordSuccess(sourceId, checkpoint, formatSourceCheckpointPreview(checkpoint))
    return {
      queuedJobs: appended > 0 ? [...deps.queuedJobsForNewItems] : [],
      counts,
      ...(emptyIsNormal ? { emptyIsNormal: true } : {})
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Collection failed.'
    await deps.recordFailure(sourceId, reason)
    // 读者可见的原因照旧只用 `reason`；抓取层另带的「是谁拦的」只进作业日志。
    const diagnostic = error instanceof IntelligenceSourceFetchError ? error.diagnostic : undefined
    return {
      queuedJobs: [],
      counts: Object.freeze({ ...EMPTY_SOURCE_COLLECTION_COUNTS, httpCalls, fetchedBytes }),
      reasonCode: 'collect-failed',
      reason,
      ...(diagnostic === undefined ? {} : { diagnostic })
    }
  }
}
