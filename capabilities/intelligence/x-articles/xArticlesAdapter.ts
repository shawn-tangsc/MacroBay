import type { AppendRawRecordInput, IntelligenceSourceAdapter, IntelligenceSourceConfig } from '@capabilities/data-sources'

import {
  buildXArticleStatusUrl,
  buildXArticlesListUrl,
  xArticleDedupeKey,
  xArticleRawPayloadOf,
  xArticleRawRecordOf,
  xArticlesAccountsOf,
  X_ARTICLES_DEFAULT_MAX_AGE_DAYS,
  X_ARTICLES_MAX_ACCOUNTS_PER_POLL,
  X_ARTICLES_MAX_DETAILS_PER_POLL,
  X_ARTICLES_MAX_REQUESTS_PER_ROUND,
  X_ARTICLES_PARSER_VERSION,
  parseXArticleRawPayload,
  parseXArticleStatusResponse,
  parseXArticlesListResponse,
  normalizeXArticleItem,
  type XArticleListEntry
} from './xArticlesParser'

type XArticlesLog = (line: string) => void

export type XArticlesAdapterDeps = Readonly<{
  /** 只给用例固定时钟；生产走墙钟。 */
  now?: () => Date
  log?: XArticlesLog
}>

function readLimit(config: IntelligenceSourceConfig, key: string, fallback: number, hardCap: number): number {
  const raw = Number(config.adapterConfig[key])
  const value = Number.isSafeInteger(raw) && raw > 0 ? raw : fallback
  return Math.min(value, hardCap)
}

function readMaxAgeDays(config: IntelligenceSourceConfig): number {
  const raw = Number(config.adapterConfig.maxAgeDays)
  return Number.isFinite(raw) && raw > 0 ? raw : X_ARTICLES_DEFAULT_MAX_AGE_DAYS
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 429/5xx（以及超时）不是单账号问题：本轮提前结束，不继续打后面的账号/文章。
 * 其它错误（单账号 404、响应形状坏掉）只算这一个账号/文章失败，其余照常。
 */
function isRoundAbortError(message: string): boolean {
  return /HTTP (429|5\d\d)\b/i.test(message) || /timed out|timeout/i.test(message)
}

function abortMessage(error: unknown): string {
  const message = errorMessage(error)
  return message.length > 0 ? message : 'X Articles request failed.'
}

/**
 * `x-articles` 采集器：逐账号读文章列表 → 取最新未见文章 → 按 status id 取 blocks 详情。
 *
 * 预算：单轮最多 20 账号 + 10 详情 = 30 次请求（与 10 分钟一轮的 balanced 档一起，
 * 平均 ≤3 次/分钟，远低于服务方 1000 次/分钟/IP 的口径）。串行调用；429/5xx/超时提前结束本轮
 * 并写日志，不把失败当空成功。账号/文章的失败日志是结构化行，失败总数进源健康。
 */
export function createXArticlesAdapter(deps: XArticlesAdapterDeps = {}): IntelligenceSourceAdapter {
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? ((line: string) => console.log(line))
  return {
    adapterType: 'rest-api-poller',
    parserVersion: X_ARTICLES_PARSER_VERSION,
    supportedSourceIds: ['x-articles'],
    async collect({ config, runId, fetchText, isKnownDuplicate }) {
      if (!fetchText) return []
      const accounts = xArticlesAccountsOf(config.adapterConfig).slice(0, X_ARTICLES_MAX_ACCOUNTS_PER_POLL)
      if (accounts.length === 0) {
        throw new Error('X Articles account whitelist is empty; configure whitelisted accounts before collecting.')
      }
      const maxAgeDays = readMaxAgeDays(config)
      const maxDetails = readLimit(config, 'maxArticlesPerPoll', X_ARTICLES_MAX_DETAILS_PER_POLL, X_ARTICLES_MAX_DETAILS_PER_POLL)
      const maxRequests = readLimit(config, 'maxRequestsPerRound', X_ARTICLES_MAX_REQUESTS_PER_ROUND, X_ARTICLES_MAX_REQUESTS_PER_ROUND)
      const collectedAt = now()
      const failures: string[] = []
      const candidates = new Map<string, XArticleListEntry>()
      let succeededAccounts = 0
      let requests = 0
      let abortReason: string | undefined
      let budgetExhausted = false
      const logLine = (marker: string, fields: Record<string, unknown>): void => {
        log(JSON.stringify({ marker, sourceId: 'x-articles', ...fields }))
      }
      const accountFailure = (restId: string, reason: string): void => {
        failures.push(`account ${restId}: ${reason}`)
        logLine('mi.x-articles.account-failed', { restId, reason })
      }

      for (const account of accounts) {
        if (abortReason !== undefined) break
        if (requests >= maxRequests) { budgetExhausted = true; break }
        try {
          requests += 1
          const body = await fetchText(buildXArticlesListUrl(account))
          const entries = parseXArticlesListResponse(body, collectedAt, maxAgeDays)
          succeededAccounts += 1
          for (const entry of entries) {
            if (isKnownDuplicate?.(xArticleDedupeKey(entry.articleId)) === true) continue
            if (!candidates.has(entry.articleId)) candidates.set(entry.articleId, entry)
          }
        } catch (error) {
          const message = abortMessage(error)
          if (isRoundAbortError(message)) {
            abortReason = message
            logLine('mi.x-articles.round-aborted', { phase: 'accounts', restId: account.restId, reason: message })
            break
          }
          accountFailure(account.restId, message)
        }
      }

      if (succeededAccounts === 0) {
        if (abortReason !== undefined) throw new Error(`X Articles collection aborted: ${abortReason}`)
        if (failures.length > 0) throw new Error(`X Articles list failed for every account: ${failures.join('; ')}`)
      }

      const picked = [...candidates.values()]
        .filter((entry) => isKnownDuplicate?.(xArticleDedupeKey(entry.articleId)) !== true)
        .sort((left, right) => right.createdTimestamp - left.createdTimestamp || right.articleId.localeCompare(left.articleId))
        .slice(0, maxDetails)

      const records: AppendRawRecordInput[] = []
      for (const entry of picked) {
        if (abortReason !== undefined) break
        if (requests >= maxRequests) { budgetExhausted = true; break }
        try {
          requests += 1
          const body = await fetchText(buildXArticleStatusUrl(entry.statusId))
          const detail = parseXArticleStatusResponse(body)
          if (detail.articleId !== entry.articleId) {
            throw new Error(`X Article detail article ${detail.articleId} did not match listed article ${entry.articleId}.`)
          }
          records.push(xArticleRawRecordOf({
            config,
            runId,
            payload: xArticleRawPayloadOf(detail)
          }))
        } catch (error) {
          const message = abortMessage(error)
          if (isRoundAbortError(message)) {
            abortReason = message
            logLine('mi.x-articles.round-aborted', { phase: 'details', articleId: entry.articleId, statusId: entry.statusId, reason: message })
            break
          }
          failures.push(`article ${entry.articleId}: ${message}`)
          logLine('mi.x-articles.detail-failed', { articleId: entry.articleId, statusId: entry.statusId, reason: message })
        }
      }

      if (records.length === 0) {
        if (abortReason !== undefined) throw new Error(`X Articles collection aborted: ${abortReason}`)
        if (budgetExhausted) throw new Error('X Articles request budget was exhausted before any article was fetched.')
        if (failures.length > 0) throw new Error(`X Articles details failed for every candidate: ${failures.join('; ')}`)
        return []
      }
      if (budgetExhausted && requests >= maxRequests && picked.length > 0) {
        // 预算打满时本轮提前结束：已取到的记录照常交付，剩下的留给下一轮。
        logLine('mi.x-articles.round-budget-reached', { requests, maxRequests })
      }
      return records
    },
    parseRawRecord({ rawRecord }) {
      const body = rawRecord.payloadBody ?? ''
      if (!body.trim()) throw new Error('X Article raw payload is empty.')
      return parseXArticleRawPayload(JSON.parse(body))
    },
    normalizeParsedItem({ config, parsed, detectedAt }) {
      return normalizeXArticleItem({ config, parsed, detectedAt })
    }
  }
}

export const xArticlesAdapter = createXArticlesAdapter()
