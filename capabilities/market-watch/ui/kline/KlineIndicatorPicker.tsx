import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { Settings } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Modal } from '@platform/ui/components/modal'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import {
  KLINE_INDICATOR_CATEGORY_ORDER,
  KLINE_INDICATORS,
  type KlineIndicatorId,
  type KlineIndicatorState
} from './klineModel'
import {
  KLINE_LIBRARY_INDICATORS,
  type KlineLibraryIndicatorEntry
} from './klineLibraryIndicatorCatalog'
import {
  effectiveLibraryInputs,
  librarySettingFields,
  type KlineFavoriteConfig,
  type KlineFavoriteConfigs,
  type KlineSettingField
} from './klineIndicatorSettings'
import { readKlineChartPalette } from './klineChartTheme'
import { KlineFavoriteSettingsPanel } from './KlineFavoriteSettingsPanel'
import { KlineIndicatorSettingsPanel } from './KlineIndicatorSettingsPanel'

export type KlineIndicatorPickerProps = Readonly<{
  open: boolean
  indicators: KlineIndicatorState
  standardIndicators: readonly string[]
  favoriteConfigs: KlineFavoriteConfigs
  standardInputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  standardColors: Readonly<Record<string, Readonly<Record<string, string>>>>
  onToggleIndicator: (id: KlineIndicatorId) => void
  onToggleStandard: (id: string) => void
  onFavoriteConfigChange: (id: KlineIndicatorId, config: KlineFavoriteConfig) => void
  onStandardInputChange: (id: string, key: string, value: unknown) => void
  onStandardColorChange: (id: string, plotId: string, color: string) => void
  onResetFavoriteInputs: (id: KlineIndicatorId) => void
  onResetStandardInputs: (id: string) => void
  onClose: () => void
}>

const FAVORITES = 'favorites'

type Editing =
  | Readonly<{ scope: 'favorite'; id: KlineIndicatorId }>
  | Readonly<{ scope: 'library'; id: string }>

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

const CATALOG_BY_ID = new Map<string, KlineLibraryIndicatorEntry>(
  KLINE_LIBRARY_INDICATORS.map(entry => [entry.id, entry])
)

function matchesQuery(entry: KlineLibraryIndicatorEntry, query: string): boolean {
  if (query === '') return true
  const haystack = [entry.id, entry.name, entry.shortName, entry.description ?? ''].join(' ').toLowerCase()
  return haystack.includes(query)
}

/** 工具栏「指标」入口的弹窗：左边分类、右边该分类下的指标（搜索时跨分类查），不铺在工具栏上。 */
export function KlineIndicatorPicker(props: KlineIndicatorPickerProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>(FAVORITES)
  const [editing, setEditing] = useState<Editing | null>(null)

  // 关掉弹窗再打开时回到外面的分类/列表，不把上次的设置页带回来。
  useEffect(() => {
    if (props.open) return
    setEditing(null)
    setQuery('')
    setActiveCategory(FAVORITES)
  }, [props.open])

  const normalizedQuery = query.trim().toLowerCase()
  const searching = normalizedQuery !== ''
  const favoriteRows = useMemo(
    () => KLINE_INDICATORS.filter(indicator => normalizedQuery === '' ||
      indicator.id.toLowerCase().includes(normalizedQuery) ||
      resolve(indicator.labelKey).toLowerCase().includes(normalizedQuery)),
    [normalizedQuery, resolve]
  )
  const libraryRows = useMemo(() => {
    if (searching) return KLINE_LIBRARY_INDICATORS.filter(entry => matchesQuery(entry, normalizedQuery))
    if (activeCategory === FAVORITES) return []
    return KLINE_LIBRARY_INDICATORS.filter(entry => entry.category === activeCategory)
  }, [activeCategory, normalizedQuery, searching])
  const libraryGroups = useMemo(
    () => KLINE_INDICATOR_CATEGORY_ORDER
      .map(item => ({ category: item, rows: libraryRows.filter(entry => entry.category === item) }))
      .filter(group => group.rows.length > 0),
    [libraryRows]
  )
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of KLINE_LIBRARY_INDICATORS) {
      counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
    }
    return counts
  }, [])
  const favoriteCount = Object.values(props.indicators).filter(Boolean).length
  const noResults = (searching && favoriteRows.length === 0 && libraryRows.length === 0) ||
    (!searching && activeCategory === FAVORITES && favoriteRows.length === 0) ||
    (!searching && activeCategory !== FAVORITES && libraryRows.length === 0)

  const selectCategory = (category: string): void => {
    setQuery('')
    setActiveCategory(category)
  }

  const libraryRow = (entry: KlineLibraryIndicatorEntry): ReactElement => (
    <div key={entry.id} className="mi-kline-picker__row" title={entry.description ?? entry.name}>
      <label className="mi-kline-picker__row-main">
        <input
          type="checkbox"
          data-test={`kline-library-${entry.id}`}
          checked={props.standardIndicators.includes(entry.id)}
          onChange={() => props.onToggleStandard(entry.id)}
        />
        <span className="mi-kline-picker__name">{entry.name}</span>
        <span className="mi-kline-picker__code">{entry.shortName || entry.id}</span>
      </label>
      <IconButton
        icon={Settings}
        size="sm"
        ariaLabelKey="kline.indicatorSettingsAria"
        tooltipKey="kline.indicatorSettingsAria"
        resolveText={resolve}
        dataAttributes={{ 'data-test': `kline-library-settings-${entry.id}` }}
        onSelect={() => setEditing({ scope: 'library', id: entry.id })}
      />
    </div>
  )

  const favoriteRow = (indicator: (typeof KLINE_INDICATORS)[number]): ReactElement => (
    <div key={indicator.id} className="mi-kline-picker__row">
      <label className="mi-kline-picker__row-main">
        <input
          type="checkbox"
          data-test={`kline-favorite-${indicator.id}`}
          checked={props.indicators[indicator.id]}
          onChange={() => props.onToggleIndicator(indicator.id)}
        />
        <span className="mi-kline-picker__name">{resolve(indicator.labelKey)}</span>
        <span className="mi-kline-picker__code">{indicator.id}</span>
      </label>
      <IconButton
        icon={Settings}
        size="sm"
        ariaLabelKey="kline.indicatorSettingsAria"
        tooltipKey="kline.indicatorSettingsAria"
        resolveText={resolve}
        dataAttributes={{ 'data-test': `kline-favorite-settings-${indicator.id}` }}
        onSelect={() => setEditing({ scope: 'favorite', id: indicator.id })}
      />
    </div>
  )

  const editingEntry = editing?.scope === 'library' ? CATALOG_BY_ID.get(editing.id) : undefined
  const editingFavorite = editing?.scope === 'favorite'
    ? KLINE_INDICATORS.find(indicator => indicator.id === editing.id)
    : undefined
  const palette = useMemo(
    () => readKlineChartPalette(typeof document === 'undefined' ? null : document.querySelector('.mi-kline')).indicator,
    [props.open]
  )
  const settingsFields: readonly KlineSettingField[] = editing?.scope === 'library'
    ? librarySettingFields(editingEntry?.inputConfig)
    : []
  const settingsValues: Readonly<Record<string, unknown>> = editing?.scope === 'library'
    ? effectiveLibraryInputs(editingEntry?.defaultInputs ?? {}, props.standardInputs[editing.id])
    : {}
  const settingsColorFields = editing?.scope === 'library' && editingEntry !== undefined
    ? (editingEntry.plotConfig ?? [])
      .filter(plot => plot.color !== undefined && plot.color !== '')
      .map(plot => ({ id: plot.id, title: plot.title || plot.id, defaultColor: String(plot.color ?? '') }))
    : []
  const settingsTitle = editing === null
    ? ''
    : editing.scope === 'favorite' ? resolve(editingFavorite?.labelKey ?? 'indicatorsLabel') : (editingEntry?.name ?? editing.id)
  const settingsSubtitle = editing?.scope === 'library' ? editingEntry?.shortName : undefined
  const onSettingChange = (field: KlineSettingField, value: unknown): void => {
    if (editing?.scope !== 'library') return
    props.onStandardInputChange(editing.id, field.id, value)
  }
  const onSettingColorChange = (plotId: string, color: string): void => {
    if (editing?.scope !== 'library') return
    props.onStandardColorChange(editing.id, plotId, color)
  }
  const onSettingReset = (): void => {
    if (editing?.scope === 'library') props.onResetStandardInputs(editing.id)
  }

  return (
    <Modal
      open={props.open}
      width="standard"
      onClose={props.onClose}
      titleKey={editing === null ? 'kline.indicatorPickerTitle' : 'kline.indicatorSettingsAria'}
      resolveText={resolve}
      footer={(
        <div className="mi-kline-picker__footer">
          {editing === null ? null : (
            <button type="button" className="mi-kline__secondary" onClick={() => setEditing(null)}>
              {resolve('back')}
            </button>
          )}
          <button type="button" className="mi-kline__primary" onClick={props.onClose}>
            {resolve('done')}
          </button>
        </div>
      )}
    >
      {editing === null ? (
        <div className="mi-kline-picker" data-test="kline-indicator-picker">
        <nav className="mi-kline-picker__nav" aria-label={resolve('indicatorCategoryAria')}>
          <button
            type="button"
            className="mi-kline-picker__nav-item"
            data-test="kline-indicator-category-favorites"
            aria-pressed={!searching && activeCategory === FAVORITES}
            onClick={() => selectCategory(FAVORITES)}
          >
            <span>{resolve('indicatorFavoritesSection')}</span>
            <span className="mi-kline-picker__nav-count">{favoriteCount}</span>
          </button>
          {KLINE_INDICATOR_CATEGORY_ORDER.map(category => (
            <button
              key={category}
              type="button"
              className="mi-kline-picker__nav-item"
              data-test={`kline-indicator-category-${category}`}
              aria-pressed={!searching && activeCategory === category}
              onClick={() => selectCategory(category)}
            >
              <span>{resolve(KLINE_CATEGORY_LABEL_KEYS[category] ?? 'categoryAll')}</span>
              <span className="mi-kline-picker__nav-count">{categoryCounts.get(category) ?? 0}</span>
            </button>
          ))}
        </nav>

        <div className="mi-kline-picker__panel">
          <input
            type="search"
            className="mi-kline-picker__search"
            aria-label={resolve('indicatorSearchAria')}
            placeholder={resolve('indicatorSearchPlaceholder')}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <div className="mi-kline-picker__list">
            {noResults ? (
              <p className="mi-kline-picker__empty">{resolve('indicatorNoMatch')}</p>
            ) : searching ? (
              <>
                {favoriteRows.length === 0 ? null : (
                  <section className="mi-kline-picker__group" aria-label={resolve('indicatorFavoritesSection')}>
                    <h4 className="mi-kline-picker__group-title">{resolve('indicatorFavoritesSection')}</h4>
                    <div className="mi-kline-picker__rows">{favoriteRows.map(favoriteRow)}</div>
                  </section>
                )}
                {libraryGroups.map(group => (
                  <section
                    key={group.category}
                    className="mi-kline-picker__group"
                    data-test={`kline-indicator-group-${group.category}`}
                    aria-label={resolve(KLINE_CATEGORY_LABEL_KEYS[group.category] ?? 'categoryAll')}
                  >
                    <h4 className="mi-kline-picker__group-title">
                      {resolve(KLINE_CATEGORY_LABEL_KEYS[group.category] ?? 'categoryAll')}
                    </h4>
                    <div className="mi-kline-picker__rows">{group.rows.map(libraryRow)}</div>
                  </section>
                ))}
              </>
            ) : activeCategory === FAVORITES ? (
              <div className="mi-kline-picker__rows">{favoriteRows.map(favoriteRow)}</div>
            ) : (
              <div className="mi-kline-picker__rows">{libraryRows.map(libraryRow)}</div>
            )}
          </div>
        </div>
        </div>
      ) : editing.scope === 'favorite' ? (
        <KlineFavoriteSettingsPanel
          id={editing.id}
          config={props.favoriteConfigs[editing.id]}
          palette={palette}
          onChange={config => props.onFavoriteConfigChange(editing.id, config)}
          onReset={() => props.onResetFavoriteInputs(editing.id)}
        />
      ) : (
        <KlineIndicatorSettingsPanel
          title={settingsTitle}
          {...(settingsSubtitle === undefined || settingsSubtitle === '' ? {} : { subtitle: settingsSubtitle })}
          fields={settingsFields}
          colorFields={settingsColorFields}
          colors={props.standardColors[editing.id] ?? {}}
          values={settingsValues}
          onChange={onSettingChange}
          onColorChange={onSettingColorChange}
          onReset={onSettingReset}
        />
      )}
    </Modal>
  )
}

/** 给图表状态做去重：意外重复的 id 只算一次。 */
export function uniqueStandardIndicators(ids: readonly string[]): readonly string[] {
  return [...new Set(ids.filter(id => CATALOG_BY_ID.has(id)))]
}
