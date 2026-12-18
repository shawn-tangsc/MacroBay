import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'

export type MetricFetchTarget = {
  url: string
  symbol?: string
  metricKey?: string
  seriesId?: string
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
}

export type MetricFetchTargetsResolution = Readonly<{
  targets: readonly MetricFetchTarget[]
}>

/** 能力/产品注册的取数目标解析器：认领该 config 返回 `{ targets }`；不认领返回 undefined。 */
export type MetricFetchTargetsResolver = (
  config: IntelligenceSourceConfig
) => MetricFetchTargetsResolution | undefined

const resolvers: MetricFetchTargetsResolver[] = []

export function registerMetricFetchTargetsResolver(resolver: MetricFetchTargetsResolver): void {
  resolvers.push(resolver)
}

export function resetMetricFetchTargetsResolversForTests(): void {
  resolvers.length = 0
}

/** 只问注册表：undefined = 没有解析器认领（调用方按自己的通用规则处理）。 */
export function resolveRegisteredMetricFetchTargets(config: IntelligenceSourceConfig): MetricFetchTarget[] | undefined {
  for (const resolver of resolvers) {
    const result = resolver(config)
    if (result !== undefined) return [...result.targets]
  }
  return undefined
}

export function resolveMetricFetchTargets(config: IntelligenceSourceConfig): MetricFetchTarget[] {
  const registered = resolveRegisteredMetricFetchTargets(config)
  if (registered !== undefined) return registered

  const endpointUrl = String(config.adapterConfig.endpointUrl ?? '').trim()
  if (!endpointUrl) return []

  const symbolParam = String(config.adapterConfig.symbolParam ?? '').trim()
  const symbols = normalizeSymbols(config.adapterConfig.symbols)
  const fallbackSymbol = String(config.adapterConfig.symbol ?? '').trim().toUpperCase()

  if (symbolParam && symbols.length > 0) {
    const baseUrl = endpointUrl.split('?')[0]!
    const staticParams = readStaticQueryParams(endpointUrl)
    return symbols.map((symbol) => ({
      symbol,
      url: buildSymbolUrl(baseUrl, symbolParam, symbol, staticParams, config.adapterConfig)
    }))
  }

  if (endpointUrl) {
    return [{ url: endpointUrl, symbol: fallbackSymbol || undefined }]
  }

  return []
}

function normalizeSymbols(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((entry) => String(entry).trim().toUpperCase()).filter(Boolean))].slice(0, 20)
}

function readStaticQueryParams(endpointUrl: string): URLSearchParams {
  const queryIndex = endpointUrl.indexOf('?')
  if (queryIndex < 0) return new URLSearchParams()
  return new URLSearchParams(endpointUrl.slice(queryIndex + 1))
}

function buildSymbolUrl(
  baseUrl: string,
  symbolParam: string,
  symbol: string,
  staticParams: URLSearchParams,
  adapterConfig: Record<string, unknown>
): string {
  const params = new URLSearchParams(staticParams)
  params.set(symbolParam, symbol)
  if (adapterConfig.limit !== undefined && !params.has('limit')) {
    params.set('limit', String(adapterConfig.limit))
  }
  const query = params.toString()
  return query ? `${baseUrl}?${query}` : baseUrl
}
