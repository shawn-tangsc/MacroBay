import { hashPayload } from '@platform/jobs'
import { normalizeEventType, type IntelligenceSourceAdapter } from '@capabilities/data-sources'

import {
  BLOCKBEATS_NEWSFLASH_PARSER_VERSION,
  BLOCKBEATS_NEWSFLASH_SOURCE_ID,
  blockbeatsNewsflashToRawRecords,
  buildBlockbeatsNewsflashUrl,
  parseBlockbeatsNewsflashPayload,
  parseBlockbeatsNewsflashResponse
} from './blockbeatsNewsflashParser'

export type BlockbeatsNewsflashAdapterDeps = Readonly<{
  /** 只给用例固定时钟；生产走墙钟。 */
  now?: () => Date
}>

export function createBlockbeatsNewsflashAdapter(deps: BlockbeatsNewsflashAdapterDeps = {}): IntelligenceSourceAdapter {
  const now = deps.now ?? (() => new Date())
  const collectOutcome: NonNullable<IntelligenceSourceAdapter['collectDetailed']> = async (input) => {
    const { config, runId, fetchText } = input
    if (!fetchText) return { records: [], emptyIsNormal: true }
    const url = buildBlockbeatsNewsflashUrl({
      endpointUrl: config.adapterConfig.endpointUrl,
      pageSize: config.adapterConfig.pageSize,
      language: config.adapterConfig.language
    })
    // 每轮只发 1 次请求；401/403/429/5xx/超时/代理失败由 fetch 层抛出，整轮失败、不写半成品。
    const body = await fetchText(url)
    const maxAgeDays = Number(config.adapterConfig.maxAgeDays)
    const maxResponseChars = Number(config.adapterConfig.maxResponseChars)
    const result = parseBlockbeatsNewsflashResponse(body, {
      now: now(),
      ...(Number.isFinite(maxAgeDays) && maxAgeDays >= 0 ? { maxAgeDays } : {}),
      ...(Number.isFinite(maxResponseChars) && maxResponseChars > 0 ? { maxResponseChars } : {})
    })
    const records = blockbeatsNewsflashToRawRecords({ config, runId, items: result.items })
    // status=0 且窗口内无新快讯是正常空轮（不是失败）。
    return records.length === 0 ? { records, emptyIsNormal: true } : { records }
  }
  return {
    adapterType: 'rest-api-poller',
    parserVersion: BLOCKBEATS_NEWSFLASH_PARSER_VERSION,
    supportedSourceIds: [BLOCKBEATS_NEWSFLASH_SOURCE_ID],
    async collect(input) {
      return (await collectOutcome(input)).records
    },
    collectDetailed: collectOutcome,
    parseRawRecord({ rawRecord }) {
      const parsed = parseBlockbeatsNewsflashPayload(rawRecord.payloadBody ?? '')
      return {
        externalId: parsed.externalId,
        ...(parsed.sourceUrl === undefined ? {} : { sourceUrl: parsed.sourceUrl }),
        publishedAtRaw: parsed.publishedAtRaw,
        publishedAt: parsed.publishedAt,
        title: parsed.title,
        ...(parsed.summary === undefined ? {} : { summary: parsed.summary }),
        bodyText: parsed.bodyText,
        bodyHash: hashPayload(parsed.bodyText),
        eventType: 'news',
        severityHint: 'info'
      }
    },
    normalizeParsedItem({ config, parsed, detectedAt }) {
      const externalId = parsed.externalId ?? hashPayload(parsed.bodyText).slice(0, 16)
      const key = `${BLOCKBEATS_NEWSFLASH_SOURCE_ID}:${externalId}`
      const eventType = normalizeEventType({
        eventType: parsed.eventType,
        sourceCategory: config.category,
        clusterType: 'news-event'
      })
      return {
        canonicalDedupeKey: key,
        title: parsed.title,
        ...(parsed.summary === undefined ? {} : { summary: parsed.summary }),
        ...(parsed.sourceUrl === undefined ? {} : { url: parsed.sourceUrl }),
        ...(parsed.publishedAt === undefined ? {} : { publishedAt: parsed.publishedAt }),
        detectedAt,
        eventType,
        severityHint: parsed.severityHint ?? 'info',
        clusterKey: key,
        clusterType: 'news-event'
      }
    }
  }
}

export const blockbeatsNewsflashAdapter = createBlockbeatsNewsflashAdapter()
