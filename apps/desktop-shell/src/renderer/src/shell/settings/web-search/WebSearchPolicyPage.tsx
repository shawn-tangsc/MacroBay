import { InputNumber, Select, Switch } from 'antd'

import type {
  SafeWebSearchProviderView,
  WebSearchCapability,
  WebSearchProviderId,
  WebSearchSettings
} from '@platform/ai/web-search/contracts/webSearchContracts'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { PlatformText } from '../../../i18n/platformText'
import { WebSearchBlacklistSettings } from './WebSearchBlacklistSettings'
import { WebSearchCompressionSettings } from './WebSearchCompressionSettings'
import { WebSearchFormRow } from './WebSearchFormGrid'
import {
  resolveWebSearchProviderOption,
  resolveWebSearchStatusText,
  WEB_SEARCH_STATUS_KEYS,
  WEB_SEARCH_STATUS_TONES,
  type WebSearchProviderOptionReason
} from './webSearchAvailability'

type WebSearchPolicyPageProps = {
  labels: PlatformText['webSearch']
  settings: WebSearchSettings
  providers: SafeWebSearchProviderView[]
  onChange: (patch: Partial<WebSearchSettings>) => void
}

type ProviderOption = {
  value: WebSearchProviderId
  label: string
  disabled: boolean
}

/**
 * PLAT-60 · 策略页：只放全局行为（默认谁、结果多少、怎么裁、屏蔽谁）。
 * 供应商凭据 / 端点 / 启用开关不在这里。
 */
export function WebSearchPolicyPage({
  labels,
  settings,
  providers,
  onChange
}: WebSearchPolicyPageProps): React.ReactElement {
  const formatTime = useShellTimeFormat()
  const fetchOptions = providerOptions(labels, settings, providers, 'fetchUrls')
  const chain = providers
    .filter((provider) => provider.search?.inChain === true)
    .sort((left, right) =>
      (left.search?.position ?? Number.MAX_SAFE_INTEGER) - (right.search?.position ?? Number.MAX_SAFE_INTEGER)
    )

  return (
    <div className="web-search-policy" data-web-search-policy>
      <section className="web-search-settings-card" data-web-search-chain-card>
        <div className="section-heading" data-web-search-chain-title>
          <span>{labels.searchChainTitle}</span>
        </div>
        {chain.length === 0
          ? <p className="web-search-chain-empty" data-web-search-chain-empty>{labels.searchChainEmpty}</p>
          : <ol className="web-search-chain" data-web-search-chain>
              {chain.map((provider) => {
                const search = provider.search
                if (search === undefined) return null
                return <li
                  className="web-search-chain-item"
                  data-web-search-chain-position={search.position}
                  data-web-search-chain-provider={provider.id}
                  key={provider.id}>
                  <span className="web-search-chain-name">{provider.name}</span>
                  <StatusPill
                    tone={WEB_SEARCH_STATUS_TONES[search.status]}
                    labelKey={WEB_SEARCH_STATUS_KEYS[search.status]}
                    resolveText={(key) => resolveWebSearchStatusText(labels, key)}
                  />
                  {search.resetAt === undefined
                    ? null
                    : <span className="web-search-chain-reset">{labels.searchResetAt(formatTime(search.resetAt))}</span>}
                </li>
              })}
            </ol>}
      </section>

      <section className="web-search-settings-card">
        <div className="section-heading">
          <span>{labels.defaultProvidersSection}</span>
        </div>
        <div className="web-search-form">
          <WebSearchFormRow label={labels.defaultFetchRow} hint={labels.defaultFetchProviderHint}>
            <div data-web-search-default-select="fetchUrls">
              <Select
                value={settings.defaultFetchProviderId}
                options={fetchOptions}
                onChange={(defaultFetchProviderId: WebSearchProviderId) => onChange({ defaultFetchProviderId })}
              />
            </div>
          </WebSearchFormRow>
        </div>
      </section>

      <section className="web-search-settings-card">
        <div className="section-heading">
          <span>{labels.resultsSection}</span>
        </div>
        <div className="web-search-form">
          <WebSearchFormRow label={labels.maxResults} hint={labels.maxResultsHint}>
            <InputNumber
              className="web-search-input-narrow"
              min={1}
              max={10}
              value={settings.maxResults}
              onChange={(maxResults) =>
                onChange({ maxResults: typeof maxResults === 'number' ? maxResults : settings.maxResults })
              }
            />
          </WebSearchFormRow>
          <WebSearchFormRow label={labels.searchWithDate} hint={labels.searchWithDateHint}>
            <Switch
              checked={settings.searchWithDate}
              onChange={(searchWithDate) => onChange({ searchWithDate })}
            />
          </WebSearchFormRow>
        </div>
      </section>

      <WebSearchCompressionSettings
        labels={labels}
        value={settings.compression}
        onChange={(compression) => onChange({ compression })}
      />
      <WebSearchBlacklistSettings
        labels={labels}
        value={settings.excludeDomains}
        onChange={(excludeDomains) => onChange({ excludeDomains })}
      />
    </div>
  )
}

function providerOptions(
  labels: PlatformText['webSearch'],
  settings: WebSearchSettings,
  providers: SafeWebSearchProviderView[],
  capability: WebSearchCapability
): ProviderOption[] {
  const candidates = providers
    .filter((provider) => provider.capabilities.some((item) => item.feature === capability))
    .map((provider) => ({
      provider,
      state: resolveWebSearchProviderOption(settings, provider, capability)
    }))
  // 可选的排在前面（原型里 Tavily/Jina 在前），置灰项保留并注明原因。
  const ordered = [...candidates.filter((item) => item.state.selectable), ...candidates.filter((item) => !item.state.selectable)]
  return ordered.map(({ provider, state }) => ({
    value: provider.id,
    label: state.selectable
      ? provider.name
      : labels.providerOptionReason(provider.name, reasonText(labels, state.reason)),
    disabled: !state.selectable
  }))
}

function reasonText(labels: PlatformText['webSearch'], reason: WebSearchProviderOptionReason): string {
  if (reason === 'missingKey') return labels.optionMissingKey
  if (reason === 'deferred') return labels.deferredBadge
  return labels.disabled
}
