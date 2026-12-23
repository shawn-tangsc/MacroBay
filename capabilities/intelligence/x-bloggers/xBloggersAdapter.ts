import type {
  AppendRawRecordInput,
  IntelligenceSourceAdapter,
  IntelligenceSourceCollectInput,
  IntelligenceSourceCollectOutcome,
  IntelligenceSourceConfig,
  IntelligenceSourcePartialFailure
} from '@capabilities/data-sources'

import {
  buildXBloggersMediaUrl,
  parseXBloggerRawPayload,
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

type XBloggersLog = (line: string) => void

export type XBloggersAdapterDeps = Readonly<{
  now?: () => Date
  log?: XBloggersLog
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
 * 一轮 ≤20 账号、每账号 1 次请求、总请求 ≤20；串行；429/5xx/超时提前结束本轮。
 * 只写 raw record（7 天保留），不触发 news enrichment/评分；全失败抛错、部分失败经
 * collectDetailed.partialFailure 进源健康，零新帖且无失败按 emptyIsNormal 正常成功。
 */
export function createXBloggersAdapter(deps: XBloggersAdapterDeps = {}): IntelligenceSourceAdapter {
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? ((line: string) => console.log(line))

  async function collectOutcome(input: IntelligenceSourceCollectInput): Promise<IntelligenceSourceCollectOutcome> {
    const { config, runId, fetchText, isKnownDuplicate } = input
    if (!fetchText) return { records: [] }
    const accounts = xArticlesAccountsOf(config.adapterConfig).slice(0, X_BLOGGERS_MAX_ACCOUNTS_PER_POLL)
    if (accounts.length === 0) {
      throw new Error('X blogger account whitelist is empty; configure whitelisted accounts before collecting.')
    }
    const apiBaseUrl = xArticlesApiBaseUrlOf(config.adapterConfig)
    if (apiBaseUrl === undefined) {
      throw new Error('X blogger apiBaseUrl is not configured; set adapterConfig.apiBaseUrl.')
    }
    const maxAgeDays = readMaxAgeDays(config)
    const maxPosts = readLimit(config, 'maxPostsPerPoll', X_BLOGGERS_MAX_POSTS_PER_POLL, X_BLOGGERS_MAX_POSTS_PER_POLL)
    const maxRequests = readLimit(config, 'maxRequestsPerRound', X_BLOGGERS_MAX_REQUESTS_PER_ROUND, X_BLOGGERS_MAX_REQUESTS_PER_ROUND)
    const collectedAt = now()
    const failureMessages: string[] = []
    const candidates = new Map<string, XBloggerPost>()
    let succeededAccounts = 0
    let requests = 0
    let abortReason: string | undefined
    let budgetExhausted = false
    const logLine = (marker: string, fields: Record<string, unknown>): void => {
      log(JSON.stringify({ marker, sourceId: 'x-bloggers', ...fields }))
    }

    for (const account of accounts) {
      if (abortReason !== undefined) break
      if (requests >= maxRequests) { budgetExhausted = true; break }
      try {
        requests += 1
        const body = await fetchText(buildXBloggersMediaUrl(account, apiBaseUrl))
        const posts = parseXBloggersMediaResponse(body, collectedAt, maxAgeDays)
        succeededAccounts += 1
        for (const post of posts) {
          if (isKnownDuplicate?.(xBloggerDedupeKey(post.id)) === true) continue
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

    if (succeededAccounts === 0) {
      if (abortReason !== undefined) throw new Error(`X blogger collection aborted: ${abortReason}`)
      if (failureMessages.length > 0) throw new Error(`X blogger media failed for every account: ${failureMessages.join('; ')}`)
    }

    const picked = [...candidates.values()]
      .filter((post) => isKnownDuplicate?.(xBloggerDedupeKey(post.id)) !== true)
      .sort((left, right) => Date.parse(right.postedAt) - Date.parse(left.postedAt) || right.id.localeCompare(left.id))
      .slice(0, maxPosts)

    const records: AppendRawRecordInput[] = picked.map((post) => xBloggerRawRecordOf({ config, runId, post }))
    if (records.length === 0) {
      if (abortReason !== undefined) throw new Error(`X blogger collection aborted: ${abortReason}`)
      if (budgetExhausted) throw new Error('X blogger request budget was exhausted before any post was fetched.')
      if (failureMessages.length > 0) throw new Error(`X blogger collection failed: ${failureMessages.join('; ')}`)
      return { records: [], emptyIsNormal: true }
    }
    if (budgetExhausted && requests >= maxRequests && picked.length > 0) {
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
