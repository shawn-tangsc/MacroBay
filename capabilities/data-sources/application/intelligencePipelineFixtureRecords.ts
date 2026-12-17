import { hashPayload } from '@platform/jobs/archive/payloadArchive'

import {
  binanceArticlesToRawRecords,
  isBinanceHtmlSource,
  parseBinanceArticleListResponse
} from '../adapters/binanceAnnouncementsParser'
import {
  githubReleasesToRawRecords,
  parseGithubReleasesResponse
} from '../adapters/githubReleasesParser'
import {
  isOkxAnnouncementsSource,
  okxAnnouncementsToRawRecords,
  parseOkxAnnouncementsResponse
} from '../adapters/okxAnnouncementsParser'
import { parseRssFeedToRawRecords } from '../adapters/rssPoller'

/**
 * 样例/回放模式把**夹具原文**变成原始记录。从 `intelligencePipeline.ts` 抽出来
 * （那个文件在体积基线里、只许变小；这一块又只服务样例模式），行为一字未改。
 *
 * 用的是采集器同一套解析器：回放存的形状必须与真机存的一致，否则「回放能读」证明不了线上能读。
 */
export function buildFixtureRawRecords(
  sourceId: string,
  runId: string,
  fixtureText: string,
  parserVersion: string
) {
  if (sourceId === 'coindesk-rss') {
    return parseRssFeedToRawRecords({ config: { sourceId }, runId, xml: fixtureText })
  }

  if (
    sourceId === 'alternative-fear-greed' ||
    sourceId === 'coingecko-market' ||
    sourceId === 'defillama-tvl' ||
    sourceId === 'binance-spot-market' ||
    sourceId === 'binance-futures-positioning' ||
    sourceId === 'bls-economic-series' ||
    sourceId === 'bea-economic-series' ||
    sourceId === 'treasury-fiscal-data'
  ) {
    return [
      {
        sourceId,
        runId,
        payloadFormat: 'json' as const,
        payloadRefType: 'inline' as const,
        payloadBody: fixtureText,
        payloadHash: hashPayload(fixtureText),
        sourceDedupeKey: `fixture:${sourceId}:${hashPayload(fixtureText).slice(0, 16)}`,
        parserVersion: 'metric-rest-api-v1',
        payloadMetaJson: fixturePayloadMeta(sourceId, fixtureText)
      }
    ]
  }

  if (sourceId === 'fred-rates-liquidity') {
    return [
      {
        sourceId,
        runId,
        payloadFormat: 'json' as const,
        payloadRefType: 'inline' as const,
        payloadBody: fixtureText,
        payloadHash: hashPayload(fixtureText),
        sourceDedupeKey: `fixture:${sourceId}:${hashPayload(fixtureText).slice(0, 16)}`,
        parserVersion: 'metric-rest-api-v1',
        payloadMetaJson: JSON.stringify(inferFredFixtureMeta(fixtureText))
      }
    ]
  }

  if (isBinanceHtmlSource(sourceId)) {
    const articles = parseBinanceArticleListResponse(fixtureText)
    return binanceArticlesToRawRecords({
      config: {
        sourceId,
        language: 'en',
        adapterConfig: {}
      } as never,
      runId,
      articles
    })
  }

  // Replay stores what the live path would have stored: the same parsers the collectors call turn the
  // fixture (the real response bytes) into one raw record per announcement / release, so a replayed
  // OKX or GitHub window is read by exactly the parser that will read the live window.
  if (isOkxAnnouncementsSource(sourceId)) {
    return okxAnnouncementsToRawRecords({
      config: { sourceId, language: 'en', adapterConfig: {} } as never,
      runId,
      announcements: parseOkxAnnouncementsResponse(fixtureText)
    })
  }

  if (sourceId === 'github-releases') {
    return githubReleasesToRawRecords({
      config: { sourceId, language: 'en', adapterConfig: {} } as never,
      runId,
      releases: parseGithubReleasesResponse(fixtureText)
    })
  }

  return [
    {
      sourceId,
      runId,
      payloadFormat: 'json' as const,
      payloadRefType: 'inline' as const,
      payloadBody: fixtureText,
      payloadHash: hashPayload(fixtureText),
      sourceDedupeKey: `fixture:${sourceId}:${hashPayload(fixtureText).slice(0, 16)}`,
      parserVersion
    }
  ]
}

function fixturePayloadMeta(sourceId: string, fixtureText: string): string | undefined {
  if (sourceId === 'treasury-fiscal-data') {
    return JSON.stringify({ metricKey: 'US_TGA_BALANCE' })
  }
  if (sourceId === 'bea-economic-series') {
    const payload = JSON.parse(fixtureText) as { BEAAPI?: { Results?: { Data?: Array<{ TableName?: string }> } } }
    const table = payload.BEAAPI?.Results?.Data?.[0]?.TableName
    if (table === 'T10101') return JSON.stringify({ metricKey: 'US_GDP_REAL_QOQ_ANNUALIZED' })
    return JSON.stringify({ metricKey: 'US_PCE_HEADLINE_YOY' })
  }
  return undefined
}

function inferFredFixtureMeta(fixtureText: string): { seriesId: string; metricKey: string } {
  const payload = JSON.parse(fixtureText) as { observations?: Array<{ value?: string }> }
  const latest = Number(payload.observations?.[0]?.value ?? 0)
  if (latest > 1_000_000) {
    return { seriesId: 'WALCL', metricKey: 'FED_BALANCE_SHEET' }
  }
  if ((payload.observations ?? []).length >= 3 && Number(payload.observations?.[2]?.value) > Number(payload.observations?.[0]?.value)) {
    return { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD' }
  }
  return { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD' }
}
