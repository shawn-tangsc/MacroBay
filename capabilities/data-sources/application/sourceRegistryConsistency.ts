/**
 * 源注册表交叉审计：站点/源项/日历 feed 的声明形状由各 owner 自己给，
 * 审计本身只做参数化核对，不认识任何具体能力包（G11）。
 *
 * 日历 feed 归 event-watch，不在这里 import；调用方把三份声明拼起来传入。
 */
export type CatalogView = Readonly<{
  sourceId: string
  readiness?: string
  visibility?: string
  supportsRunNow: boolean
}>

export type ProviderSourceView = Readonly<{
  sourceId: string
  providerId: string
  readiness: string
  visibility: string
  capabilities: Readonly<{ runNow: string }>
  adapterRef?: string
}>

export type CalendarFeedView = Readonly<{ feedId: string; providerId: string }>

export type RegistryAuditFinding = Readonly<{ code: string; sourceId: string; detail: string }>

export type RegistryAuditInput = Readonly<{
  catalog: readonly CatalogView[]
  providers: readonly ProviderSourceView[]
  feeds: readonly CalendarFeedView[]
  /** 已登记站点清单（可选）；只用于零使用站点报告，不参与判错。 */
  sites?: readonly string[]
}>

export type SourceSiteUsageReport = Readonly<{
  usesBySite: Readonly<Record<string, number>>
  orphanSites: readonly string[]
}>

export function auditSourceRegistries(input: RegistryAuditInput): readonly RegistryAuditFinding[] {
  const findings: RegistryAuditFinding[] = []
  const catalogById = new Map(input.catalog.map((source) => [source.sourceId, source]))
  const providerById = new Map(input.providers.map((source) => [source.sourceId, source]))
  const feedById = new Map(input.feeds.map((feed) => [feed.feedId, feed]))

  for (const source of input.catalog) {
    if (!providerById.has(source.sourceId)) {
      findings.push({ code: 'catalog-source-unregistered', sourceId: source.sourceId, detail: 'sourceCatalog has it, providerRegistry does not' })
    }
  }

  for (const source of input.providers) {
    if (source.adapterRef !== undefined && !catalogById.has(source.adapterRef)) {
      findings.push({ code: 'adapter-ref-missing', sourceId: source.sourceId, detail: `adapterRef ${source.adapterRef} is not in sourceCatalog` })
    }
    const isCalendarFeed = feedById.has(source.sourceId)
    if (!catalogById.has(source.sourceId) && !isCalendarFeed) {
      findings.push({ code: 'provider-source-uncollected', sourceId: source.sourceId, detail: 'providerRegistry has it, neither sourceCatalog nor calendarFeedRegistry does' })
    }
  }

  for (const feed of input.feeds) {
    const source = providerById.get(feed.feedId)
    if (!source) {
      findings.push({ code: 'calendar-feed-unregistered', sourceId: feed.feedId, detail: 'calendarFeedRegistry has it, providerRegistry does not' })
      continue
    }
    if (source.providerId !== feed.providerId) {
      findings.push({ code: 'calendar-provider-mismatch', sourceId: feed.feedId, detail: `${feed.providerId} vs ${source.providerId}` })
    }
  }

  for (const providerSource of input.providers) {
    const catalogSource = catalogById.get(providerSource.sourceId)
    if (!catalogSource) continue
    const catalogReadiness = catalogSource.readiness ?? 'live'
    if (catalogReadiness !== providerSource.readiness) {
      findings.push({ code: 'readiness-disagreement', sourceId: providerSource.sourceId, detail: `${catalogReadiness} vs ${providerSource.readiness}` })
    }
    const catalogHidden = catalogSource.visibility === 'hidden'
    const providerHidden = providerSource.visibility === 'hidden'
    if (catalogHidden !== providerHidden) {
      findings.push({ code: 'visibility-disagreement', sourceId: providerSource.sourceId, detail: `catalog hidden=${catalogHidden}, provider hidden=${providerHidden}` })
    }
    const providerRunnable = providerSource.capabilities.runNow !== 'none'
    if (catalogSource.supportsRunNow !== providerRunnable) {
      findings.push({ code: 'run-now-disagreement', sourceId: providerSource.sourceId, detail: `catalog ${catalogSource.supportsRunNow}, provider runNow=${providerSource.capabilities.runNow}` })
    }
  }

  return findings
}

/** 站点引用次数与孤儿站点：只作为报告，不进 findings。 */
export function reportSourceSiteUsage(input: RegistryAuditInput): SourceSiteUsageReport {
  const uses: Record<string, number> = {}
  for (const site of input.sites ?? []) uses[site] = 0
  for (const source of input.providers) {
    uses[source.providerId] = (uses[source.providerId] ?? 0) + 1
  }
  for (const feed of input.feeds) {
    uses[feed.providerId] = (uses[feed.providerId] ?? 0) + 1
  }
  const orphanSites = Object.entries(uses).filter(([, count]) => count === 0).map(([site]) => site).sort()
  return Object.freeze({ usesBySite: Object.freeze(uses), orphanSites: Object.freeze(orphanSites) })
}
