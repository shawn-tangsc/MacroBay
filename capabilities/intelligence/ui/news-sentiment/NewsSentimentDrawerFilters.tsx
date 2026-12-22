import { Button, Select } from 'antd'

import type { DrawerSourceOption } from './newsSentimentDrawerModel'
import type { NewsSentimentFilters } from './types'
import { useNewsSentimentUi } from './runtime'

const BASE = 'pages.intelligence.portal.newsSentiment'

/**
 * 舆情视图的四维筛选：方向、来源、中性、范围。
 *
 * 它们只对新闻列表生效，所以只挂在「舆情」页签的内容里——抽屉切到热点巡榜/每日综述时，
 * 这整行不进 DOM（不是禁用一排按不动的假控件）。清空按钮只在读者自己筛过东西时出现。
 */
export function NewsSentimentDrawerFilters(props: {
  filters: NewsSentimentFilters
  onFilters: (next: Partial<NewsSentimentFilters>) => void
  sourceOptions: readonly DrawerSourceOption[]
}): React.ReactElement {
  const { text } = useNewsSentimentUi()
  return (
    <div className="mi-news-drawer__filters">
      <label>
        <span>{text(`${BASE}.drawer.filters.direction`)}</span>
        <Select
          aria-label={text(`${BASE}.drawer.filters.direction`)}
          onChange={(value) => props.onFilters({ direction: value })}
          options={[
            { value: 'all', label: text(`${BASE}.drawer.filters.all`) },
            { value: 'bullish', label: text(`${BASE}.labels.bullish`) },
            { value: 'bearish', label: text(`${BASE}.labels.bearish`) },
            { value: 'neutral', label: text(`${BASE}.labels.neutral`) },
            { value: 'mixed', label: text(`${BASE}.labels.mixed`) }
          ]}
          size="small"
          value={props.filters.direction}
        />
      </label>
      <label>
        <span>{text(`${BASE}.drawer.filters.source`)}</span>
        <Select
          aria-label={text(`${BASE}.drawer.filters.source`)}
          onChange={(value) => props.onFilters({ sourceId: value })}
          options={[...props.sourceOptions]}
          size="small"
          value={props.filters.sourceId}
        />
      </label>
      <label>
        <span>{text(`${BASE}.neutralFilter.label`)}</span>
        <Select
          aria-label={text(`${BASE}.neutralFilter.label`)}
          onChange={(value: 'include' | 'exclude') => props.onFilters({ includeNeutral: value === 'include' })}
          options={[
            { value: 'include', label: text(`${BASE}.neutralFilter.all`) },
            { value: 'exclude', label: text(`${BASE}.neutralFilter.exclude`) }
          ]}
          popupMatchSelectWidth={false}
          size="small"
          style={{ minWidth: 108 }}
          value={props.filters.includeNeutral ? 'include' : 'exclude'}
        />
      </label>
      <label>
        <span>{text(`${BASE}.drawer.filters.scope`)}</span>
        <Select
          aria-label={text(`${BASE}.drawer.filters.scope`)}
          onChange={(value) => props.onFilters({ scope: value })}
          options={[
            { value: 'market', label: text(`${BASE}.drawer.scope.market`) },
            { value: 'BTC', label: text(`${BASE}.drawer.scope.BTC`) },
            { value: 'ETH', label: text(`${BASE}.drawer.scope.ETH`) }
          ]}
          size="small"
          value={props.filters.scope}
        />
      </label>
      {props.filters.direction !== 'all' || props.filters.sourceId !== 'all' || props.filters.scope !== 'market' ? (
        <Button className="mi-news-drawer__action" onClick={() => props.onFilters({ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true })} size="small">
          {text(`${BASE}.drawer.clearFilters`)}
        </Button>
      ) : null}
    </div>
  )
}
