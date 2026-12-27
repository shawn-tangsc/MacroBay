import type {
  AppendRawRecordInput,
  IntelligenceSourceAdapter,
  IntelligenceSourceCollectInput,
  IntelligenceSourceCollectOutcome,
  IntelligenceSourceConfig,
  IntelligenceSourcePartialFailure
} from '@capabilities/data-sources'

import {
  buildXBloggerStatusUrl,
  buildXBloggersMediaUrl,
  parseXBloggerRawPayload,
  parseXBloggerSingleStatusResponse,
  parseXBloggersMediaResponse,
  normalizeXBloggerItem,
  xBloggerDedupeKey,
  xBloggerRawRecordOf,
  X_BLOGGERS_DEFAULT_MAX_AGE_DAYS,
  X_BLOGGERS_MAX_ACCOUNTS_PER_POLL,
  X_BLOGGERS_MAX_POSTS_PER_POLL,
  X_BLOGGERS_MAX_REQUESTS_PER_ROUND,
  X_BLOGGERS_PARSER_VERSION,
  type XBloggerPost
} from './xBloggersParser'
import { xArticlesAccountsOf, xArticlesApiBaseUrlOf } from '../x-articles/xArticlesParser'
import {
  resolveXBloggerWhitelist,
  xBloggerWhitelistDefaultsFromConfig,
  type XBloggerWhitelistReadResult
} from '../contracts/xBloggerWhitelist'
import { bloggerMetricsPolicy } from '../contracts/bloggerMetrics'
import {
  configuredXBloggersMetricsPort,
  recordXBloggerObservation
} from './xBloggersMetricsSink'

type XBloggersLog = (line: string) => void

export type XBloggersAdapterDeps = Readonly<{
  now?: () => Date
  log?: XBloggersLog
  /** 运行时注入的白名单读口（架构设计 §3.2）：每轮采集现读一次；error 抛具名、不回落默认。 */
  readWhitelist?: () => XBloggerWhitelistReadResult
}>

function readLimit(config: IntelligenceSourceConfig, key: string, fallback: number, hardCap: number): number {
  const raw = Number(config.adapterConfig[key])
  const value = Number.isSafeInteger(raw) && raw > 0 ? raw : fallback
  return Math.min(value, hardCap)
}

function readMaxAgeDays(config: IntelligenceSourceConfig): number {
  const raw = Number(config.adapterConfig.maxAgeDays)
  return Number.isFinite(raw) && raw > 0 ? raw : X_BLOGGERS_DEFAULT_MAX_AGE_DAYS
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRoundAbortError(message: string): boolean {
  return /HTTP (429|5\d\d)\b/i.test(message) || /timed out|timeout/i.test(message)
}

/**
 * `x-bloggers` 采集器：逐博主读 `/2/profile/id:<restId>/media`（临时路径，只覆盖带图/视频且有文字的帖子）。
 *
 * 名单不设条数上限；单轮最多 `maxRequestsPerRound`（20）次请求，账号数超过每轮上限时**按批轮转**：
 * 记一个进程内游标，跨轮覆盖全部账号（不截断名单、不饿死后面的账号）；串行；源端 429/5xx/超时
 * 提前结束本轮、按现有失败/部分失败语义上报。`maxPostsPerPoll` 只是每轮帖子数上限，不是账号上限。
 * 只写 raw record（7 天保留），不触发 news enrichment/评分；全失败抛错、部分失败经
 * collectDetailed.partialFailure 进源健康，零新帖且无失败按 emptyIsNormal 正常成功。
 */
export function createXBloggersAdapter(deps: XBloggersAdapterDeps = {}): IntelligenceSourceAdapter {
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? ((line: string) => console.log(line))
  /** 超过每轮上限时跨轮轮转的起始下标（同一适配器实例内持久；重启后从 0 开始，仍会跨轮覆盖）。 */
  let accountCursor = 0

  async function collectOutcome(input: IntelligenceSourceCollectInput): Promise<IntelligenceSourceCollectOutcome> {
    const { config, runId, fetchText, isKnownDuplicate, existingRecordParserVersion, existingRecords } = input
    if (!fetchText) return { records: [] }
    const allAccounts = (() => {
      if (deps.readWhitelist === undefined) return xArticlesAccountsOf(config.adapterConfig)
      const resolved = resolveXBloggerWhitelist({
        read: deps.readWhitelist(),
        defaults: xBloggerWhitelistDefaultsFromConfig(config.adapterConfig.accounts)
      })
      if (resolved.state === 'error') {
        throw new Error(`x-blogger-whitelist-unreadable:${resolved.reason}`)
      }
      return resolved.accounts
    })()
    if (allAccounts.length === 0) {
      throw new Error('X blogger account whitelist is empty; configure whitelisted accounts before collecting.')
    }
    const apiBaseUrl = xArticlesApiBaseUrlOf(config.adapterConfig)
    if (apiBaseUrl === undefined) {
      throw new Error('X blogger apiBaseUrl is not configured; set adapterConfig.apiBaseUrl.')
    }
    const maxAgeDays = readMaxAgeDays(config)
    const maxPosts = readLimit(config, 'maxPostsPerPoll', X_BLOGGERS_MAX_POSTS_PER_POLL, X_BLOGGERS_MAX_POSTS_PER_POLL)
    const maxAccounts = readLimit(config, 'maxAccountsPerPoll', X_BLOGGERS_MAX_ACCOUNTS_PER_POLL, X_BLOGGERS_MAX_ACCOUNTS_PER_POLL)
    const maxRequests = readLimit(config, 'maxRequestsPerRound', X_BLOGGERS_MAX_REQUESTS_PER_ROUND, X_BLOGGERS_MAX_REQUESTS_PER_ROUND)
    const rotationNeeded = allAccounts.length > maxAccounts
    const batchSize = Math.min(maxAccounts, maxRequests)
    const batchStart = rotationNeeded ? accountCursor % allAccounts.length : 0
    const accounts = rotationNeeded
      ? Array.from({ length: batchSize }, (_, offset) => allAccounts[(batchStart + offset) % allAccounts.length]!)
      : allAccounts
    const collectedAt = now()
    const failureMessages: string[] = []
    const candidates = new Map<string, XBloggerPost>()
    /** 本轮 `/media` 已见过的 status id（含已是最新 parserVersion 的），避免兜底重复请求单帖。 */
    const seenIds = new Set<string>()
    /** parserVersion 升级后需要原地刷新 payload 的已有帖子 id（同 x:post:<id> 去重键）。 */
    const staleIds = new Set<string>()
    /** 本轮已经请求过 /status 的 status id，防止旧回填与增速补点重复请求同一帖。 */
    const requestedStatusIds = new Set<string>()
    let succeededAccounts = 0
    let processedAccounts = 0
    let requests = 0
    let abortReason: string | undefined
    let budgetReached = false
    /** 本轮真正解析到的帖子数（含已被去重/版本跳过的）；区分「预算到顶」与「零取到」。 */
    let fetchedPostCount = 0
    const logLine = (marker: string, fields: Record<string, unknown>): void => {
      log(JSON.stringify({ marker, sourceId: 'x-bloggers', ...fields }))
    }

    for (const account of accounts) {
      if (abortReason !== undefined) break
      if (requests >= maxRequests) { budgetReached = true; break }
      try {
        requests += 1
        processedAccounts += 1
        const body = await fetchText(buildXBloggersMediaUrl(account, apiBaseUrl))
        const posts = parseXBloggersMediaResponse(body, collectedAt, maxAgeDays)
        succeededAccounts += 1
        fetchedPostCount += posts.length
        for (const post of posts) {
          // 每轮每帖都记一次观察：在去重/parserVersion 跳过之前（已有帖也要更新最新计数与样本）。
          recordXBloggerObservation({ post, source: 'media', observedAt: collectedAt.toISOString() })
          seenIds.add(post.id)
          const key = xBloggerDedupeKey(post.id)
          const existingVersion = existingRecordParserVersion?.(key)
          if (existingVersion !== undefined) {
            if (existingVersion === X_BLOGGERS_PARSER_VERSION) continue
            staleIds.add(post.id)
          } else if (isKnownDuplicate?.(key) === true) {
            continue
          }
          if (!candidates.has(post.id)) candidates.set(post.id, post)
        }
      } catch (error) {
        const message = errorMessage(error) || 'X blogger request failed.'
        if (isRoundAbortError(message)) {
          abortReason = message
          logLine('mi.x-bloggers.round-aborted', { phase: 'accounts', restId: account.restId, reason: message })
          break
        }
        failureMessages.push(`account ${account.restId}: ${message}`)
        logLine('mi.x-bloggers.account-failed', { restId: account.restId, reason: message })
      }
    }
    if (rotationNeeded) accountCursor = (batchStart + processedAccounts) % allAccounts.length

    if (succeededAccounts === 0) {
      if (abortReason !== undefined) throw new Error(`X blogger collection aborted: ${abortReason}`)
      if (failureMessages.length > 0) throw new Error(`X blogger media failed for every account: ${failureMessages.join('; ')}`)
    }

    /**
     * 旧 parserVersion payload 回填兜底：`/media` 只返回最近 15–20 条，窗口内更早的旧记录拿不到媒体；
     * 对没被 `/media` 覆盖到的旧记录逐条取 `/2/status/<id>` 单帖，仍走同一套过滤口径。
     * 单帖回填失败只留日志、不把整轮记成部分失败；旧记录原样保留，下一轮可重试。
     */
    if (abortReason === undefined && existingRecords !== undefined) {
      const queuedStale = new Set<string>()
      const staleRecords = existingRecords().filter((record) => {
        if (!record.sourceDedupeKey.startsWith('x:post:')
          || record.parserVersion === undefined
          || record.parserVersion === X_BLOGGERS_PARSER_VERSION
          || queuedStale.has(record.sourceDedupeKey)) return false
        queuedStale.add(record.sourceDedupeKey)
        return true
      })
      for (const record of staleRecords) {
        const statusId = record.sourceDedupeKey.slice('x:post:'.length)
        if (seenIds.has(statusId)) continue
        if (requests >= maxRequests) { budgetReached = true; break }
        const url = buildXBloggerStatusUrl(statusId, apiBaseUrl)
        if (url === undefined) continue
        requestedStatusIds.add(statusId)
        try {
          requests += 1
          const body = await fetchText(url)
          const post = parseXBloggerSingleStatusResponse(body, collectedAt, maxAgeDays)
          if (post === undefined || post.id !== statusId) continue
          fetchedPostCount += 1
          recordXBloggerObservation({ post, source: 'status', observedAt: collectedAt.toISOString() })
          candidates.set(post.id, post)
          staleIds.add(post.id)
        } catch (error) {
          const message = errorMessage(error) || 'X blogger status refresh failed.'
          if (isRoundAbortError(message)) {
            abortReason = message
            logLine('mi.x-bloggers.round-aborted', { phase: 'refresh', statusId, reason: message })
            break
          }
          logLine('mi.x-bloggers.refresh-failed', { statusId, reason: message })
        }
      }
    }

    // 增速补点轮转（§2.3 优先级 3）：发布 0–6h、本轮未被 /media 观察过的帖，按最久未观察优先
    // 逐帖 /status 补一次；>6h 永不入选；缺 metrics 读口不补点。
    const metricsPort = configuredXBloggersMetricsPort()
    if (abortReason === undefined && metricsPort !== undefined) {
      const postedFromIso = new Date(collectedAt.getTime() - bloggerMetricsPolicy.maxPostAgeMs).toISOString()
      const rotation = metricsPort.rotationCandidates({
        postedFromIso,
        postedToIso: collectedAt.toISOString(),
        beforeObservedAt: collectedAt.toISOString()
      })
      for (const candidate of rotation) {
        if (seenIds.has(candidate.postId) || requestedStatusIds.has(candidate.postId)) continue
        if (requests >= maxRequests) { budgetReached = true; break }
        const url = buildXBloggerStatusUrl(candidate.postId, apiBaseUrl)
        if (url === undefined) continue
        requestedStatusIds.add(candidate.postId)
        requests += 1
        try {
          const body = await fetchText(url)
          const post = parseXBloggerSingleStatusResponse(body, collectedAt, maxAgeDays)
          if (post === undefined || post.id !== candidate.postId) continue
          fetchedPostCount += 1
          recordXBloggerObservation({ post, source: 'status', observedAt: collectedAt.toISOString() })
        } catch (error) {
          const message = errorMessage(error) || 'X blogger status probe failed.'
          if (isRoundAbortError(message)) {
            abortReason = message
            logLine('mi.x-bloggers.round-aborted', { phase: 'rotation', statusId: candidate.postId, reason: message })
            break
          }
          logLine('mi.x-bloggers.status-probe-failed', { statusId: candidate.postId, reason: message })
        }
      }
    }

    const picked = [...candidates.values()]
      .sort((left, right) => Date.parse(right.postedAt) - Date.parse(left.postedAt) || right.id.localeCompare(left.id))
      .slice(0, maxPosts)

    const records: AppendRawRecordInput[] = picked.map((post) => {
      const record = xBloggerRawRecordOf({ config, runId, post })
      return staleIds.has(post.id) ? { ...record, refreshExisting: true } : record
    })
    if (records.length === 0) {
      if (abortReason !== undefined) throw new Error(`X blogger collection aborted: ${abortReason}`)
      if (budgetReached && fetchedPostCount === 0) throw new Error('X blogger request budget was exhausted before any post was fetched.')
      if (failureMessages.length > 0) throw new Error(`X blogger collection failed: ${failureMessages.join('; ')}`)
      return { records: [], emptyIsNormal: true }
    }
    if (budgetReached && requests >= maxRequests && picked.length > 0) {
      logLine('mi.x-bloggers.round-budget-reached', { requests, maxRequests })
    }
    const hasPartialFailure = failureMessages.length > 0 || abortReason !== undefined
    if (!hasPartialFailure) return { records }
    const details = [
      ...failureMessages,
      ...(abortReason === undefined ? [] : [`round: ${abortReason}`])
    ]
    const partialFailure: IntelligenceSourcePartialFailure = {
      failedCount: details.length,
      total: accounts.length + picked.length,
      message: `X blogger partial failure: ${details.length} of ${accounts.length + picked.length} unit(s) failed: ${details.join('; ')}`
    }
    return { records, partialFailure }
  }

  return {
    adapterType: 'rest-api-poller',
    parserVersion: X_BLOGGERS_PARSER_VERSION,
    supportedSourceIds: ['x-bloggers'],
    collect: async (input) => (await collectOutcome(input)).records,
    collectDetailed: collectOutcome,
    parseRawRecord({ rawRecord }) {
      const body = rawRecord.payloadBody ?? ''
      if (!body.trim()) throw new Error('X blogger raw payload is empty.')
      return parseXBloggerRawPayload(JSON.parse(body))
    },
    normalizeParsedItem({ config, parsed, detectedAt }) {
      return normalizeXBloggerItem({ config, parsed, detectedAt })
    }
  }
}

export const xBloggersAdapter = createXBloggersAdapter()
