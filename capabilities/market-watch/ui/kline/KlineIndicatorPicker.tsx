import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { Modal } from '@platform/ui/components/modal'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import {
  KLINE_INDICATORS,
  type KlineIndicatorId,
  type KlineIndicatorState
} from './klineModel'
import {
  KLINE_LIBRARY_INDICATORS,
  type KlineLibraryIndicatorEntry
} from './klineLibraryIndicatorCatalog'
import { KLINE_LIBRARY_INDICATOR_COUNT } from './klineLibraryIndicators'

export type KlineIndicatorPickerProps = Readonly<{
  open: boolean
  indicators: KlineIndicatorState
  standardIndicators: readonly string[]
  onToggleIndicator: (id: KlineIndicatorId) => void
  onToggleStandard: (id: string) => void
  onClose: () => void
}>

export const KLINE_CATEGORY_LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'Moving Averages': 'categoryMovingAverages',
  Volatility: 'categoryVolatility',
  'Channels & Bands': 'categoryChannels',
  Momentum: 'categoryMomentum',
  Oscillators: 'categoryOscillators',
  Trend: 'categoryTrend',
  Volume: 'categoryVolume',
  'Candlestick Patterns': 'categoryCandlestick'
})

const CATEGORIES = Object.freeze([...new Set(KLINE_LIBRARY_INDICATORS.map(entry => entry.category))])
const CATALOG_BY_ID = new Map<string, KlineLibraryIndicatorEntry>(
  KLINE_LIBRARY_INDICATORS.map(entry => [entry.id, entry])
)

function matchesQuery(entry: KlineLibraryIndicatorEntry, query: string): boolean {
  if (query === '') return true
  const haystack = [entry.id, entry.name, entry.shortName, entry.description ?? ''].join(' ').toLowerCase()
  return haystack.includes(query)
}

/** 工具栏「指标」入口的弹窗：搜索 + 分类 + 勾选，不把 163 个指标铺在工具栏上。 */
export function KlineIndicatorPicker(props: KlineIndicatorPickerProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')

  const normalizedQuery = query.trim().toLowerCase()
  const favoriteRows = useMemo(
    () => KLINE_INDICATORS.filter(indicator => normalizedQuery === '' ||
      indicator.id.toLowerCase().includes(normalizedQuery) ||
      resolve(indicator.labelKey).toLowerCase().includes(normalizedQuery)),
    [normalizedQuery, resolve]
  )
  const libraryRows = useMemo(
    () => KLINE_LIBRARY_INDICATORS.filter(entry =>
      (category === 'all' || entry.category === category) && matchesQuery(entry, normalizedQuery)),
    [category, normalizedQuery]
  )
  const toggleStandard = (id: string): void => {
    props.onToggleStandard(id)
  }

  return (
    <Modal
      open={props.open}
      width="standard"
      onClose={props.onClose}
      titleKey="kline.indicatorPickerTitle"
      resolveText={resolve}
      footer={(
        <button type="button" className="mi-kline__primary" onClick={props.onClose}>
          {resolve('done')}
        </button>
      )}
    >
      <div className="mi-kline-picker" data-test="kline-indicator-picker">
        <div className="mi-kline-picker__filters">
          <input
            type="search"
            className="mi-kline-picker__search"
            aria-label={resolve('indicatorSearchAria')}
            placeholder={resolve('indicatorSearchPlaceholder')}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <select
            className="mi-kline-picker__category"
            aria-label={resolve('indicatorCategoryAria')}
            value={category}
            onChange={event => setCategory(event.target.value)}
          >
            <option value="all">{resolve('categoryAll')}</option>
            {CATEGORIES.map(item => (
              <option key={item} value={item}>
                {resolve(KLINE_CATEGORY_LABEL_KEYS[item] ?? 'categoryAll')}
              </option>
            ))}
          </select>
        </div>

        {favoriteRows.length === 0 ? null : (
          <section className="mi-kline-picker__section" aria-label={resolve('indicatorFavoritesSection')}>
            <h4 className="mi-kline-picker__section-title">{resolve('indicatorFavoritesSection')}</h4>
            <div className="mi-kline-picker__rows">
              {favoriteRows.map(indicator => (
                <label key={indicator.id} className="mi-kline-picker__row">
                  <input
                    type="checkbox"
                    data-test={`kline-favorite-${indicator.id}`}
                    checked={props.indicators[indicator.id]}
                    onChange={() => props.onToggleIndicator(indicator.id)}
                  />
                  <span className="mi-kline-picker__name">{resolve(indicator.labelKey)}</span>
                  <span className="mi-kline-picker__code">{indicator.id}</span>
                </label>
              ))}
            </div>
          </section>
        )}

        <section
          className="mi-kline-picker__section"
          aria-label={resolve('indicatorLibrarySection', { count: KLINE_LIBRARY_INDICATOR_COUNT })}
        >
          <h4 className="mi-kline-picker__section-title">
            {resolve('indicatorLibrarySection', { count: KLINE_LIBRARY_INDICATOR_COUNT })}
          </h4>
          {libraryRows.length === 0 ? (
            <p className="mi-kline-picker__empty">{resolve('indicatorNoMatch')}</p>
          ) : (
            <div className="mi-kline-picker__rows">
              {libraryRows.map(entry => (
                <label key={entry.id} className="mi-kline-picker__row" title={entry.description ?? entry.name}>
                  <input
                    type="checkbox"
                    data-test={`kline-library-${entry.id}`}
                    checked={props.standardIndicators.includes(entry.id)}
                    onChange={() => toggleStandard(entry.id)}
                  />
                  <span className="mi-kline-picker__name">{entry.name}</span>
                  <span className="mi-kline-picker__code">{entry.shortName || entry.id}</span>
                </label>
              ))}
            </div>
          )}
        </section>

      </div>
    </Modal>
  )
}

/** 给图表状态做去重：意外重复的 id 只算一次。 */
export function uniqueStandardIndicators(ids: readonly string[]): readonly string[] {
  return [...new Set(ids.filter(id => CATALOG_BY_ID.has(id)))]
}
