import type { ReactElement, ReactNode } from 'react'

import { Segmented } from '@platform/ui/components/segmented'
import { InlineNotice } from '@platform/ui/components/inline-notice'

import type { SettingsView } from '@capabilities/data-sources'
import { SettingsSourceTree, type SourceFilter } from './SettingsSourceTree'
import { SourceConfigSurface, type SourceConfigSurfaceProps } from './SourceConfigSurface'
import { useSourcesSiteUi } from './SourcesUiContext'

// 样式跟着组件走，不跟着页面入口走：配置抽屉直接渲染本组件、不经过 settings 的 index.tsx，
// 只在那里 import 会让抽屉里的来源屏完全没有样式（2026-11-10 用户实机撞到）。
import './intelligence-sources.css'

/**
 * 「站点级数据源」的两栏：**左侧源树 + 右侧单源配置**。
 *
 * S9 收口后这里只保留站点配置（来源树 / 站点详情 / 凭据 / 启用 / 测试连接 / 健康）；
 * 源项级设置（看板业务格 / 日历源项 / 舆情源项 / 核心指标）已归各能力包 `settings/`。
 */
export type SourcesSettingsPaneProps = {
  view?: SettingsView
  selectedProviderId?: string
  onSelectProvider: (providerId: string) => void
  filter: SourceFilter
  onFilterChange: (filter: SourceFilter) => void
  /** 左栏标题与分类名等文案。 */
  treeLabels: Parameters<typeof SettingsSourceTree>[0]['labels']
  /**
   * 右栏顶部那条页面级提示（「别处改了 / 保留草稿」）。**内容与动作仍归页面**，
   * 这里只提供位置——它在右栏里、紧挨被提示的那一版，位置与抽取前一致。
   */
  notice?: ReactNode
  /**
   * 最近一次**写失败**的人话（宿主从 `useIntelligenceSourcesSettings` 里拿）。
   * 放在这里而不是只放页面提示条：失败发生在配置屏，给了就画在右栏顶部。
   */
  saveFailure?: string | null
  /** 「重试」= 再跑一次那次写（不是整页重读，读者的改动还在那次动作里）。 */
  onRetrySave?: () => void
  /** 右栏那份「事实 + 文案」组装件需要的全部入参（由调用方原样给）。 */
  surface: Omit<SourceConfigSurfaceProps, 'provider'> & { providerId?: string }
  /** 这一面显示哪几块筛选（抽屉传四块，设置页默认六项）。 */
  treeFilters?: ReadonlyArray<{ value: SourceFilter; labelKey: string }>
  /**
   * 宿主指定「这一屏只显示来源树」（抽屉把它拆成两个菜单项，页签条整条去掉）。
   * 给了 `pane` 就不画页签条、按站点级来源树渲染；没给（设置页那面）保持原行为：
   * 画六项页签、按 `filter` 切。
   */
  pane?: 'sources'
}

/** 设置页与抽屉共用的六块筛选。 */
const DEFAULT_FILTERS = [
  { value: 'all', labelKey: 'settings.intelligenceSources.sourceFilters.all' },
  { value: 'calendar', labelKey: 'settings.intelligenceSources.sourceFilters.calendar' },
  { value: 'dashboard', labelKey: 'settings.intelligenceSources.sourceFilters.dashboard' },
  { value: 'sentiment', labelKey: 'settings.intelligenceSources.sourceFilters.sentiment' },
  { value: 'pending', labelKey: 'settings.intelligenceSources.sourceFilters.pending' },
  { value: 'advanced', labelKey: 'settings.intelligenceSources.sourceFilters.advanced' }
] as const

export function SourcesSettingsPane(props: SourcesSettingsPaneProps): ReactElement {
  const runtime = useSourcesSiteUi()
  const resolveText = runtime.resolveText
  const provider = props.view?.groups
    .flatMap((group) => group.providers)
    .find((entry) => entry.providerId === props.selectedProviderId)
  const { providerId: _selected, ...surface } = props.surface
  const inlineDetail = props.pane === 'sources'
  const notices = <>
    {props.saveFailure === undefined || props.saveFailure === null || props.onRetrySave === undefined
      ? null
      : <InlineNotice
        action={{ labelKey: 'settings.intelligenceSources.saveFailureRetry', onSelect: props.onRetrySave }}
        resolveText={resolveText}
        tone="danger">{props.saveFailure}</InlineNotice>}
    {props.notice}
  </>
  const renderDetail = (entry: NonNullable<typeof provider>): ReactElement => (
    <div className="intelligence-detail-scroll"><SourceConfigSurface
      {...surface}
      provider={entry}
      /* 源项行内动作由宿主运行时提供；本组件只管插槽，不 import 其他能力包（G11）。 */
      sourceRowAction={(sourceId) => runtime.components.sourceRowAction?.(sourceId) ?? null} /></div>
  )

  if (inlineDetail) {
    return <>
      {notices}
      <aside className="intelligence-catalog-pane intelligence-catalog-pane--filtered intelligence-catalog-pane--inline">
        <SettingsSourceTree
          bare
          flat
          filter="all"
          labels={props.treeLabels}
          onFilterChange={props.onFilterChange}
          onSelectProvider={props.onSelectProvider}
          selectedProviderId={props.selectedProviderId}
          renderExpanded={renderDetail}
          view={props.view} />
      </aside>
    </>
  }

  return <>
    <aside className="intelligence-catalog-pane intelligence-catalog-pane--filtered">
      {props.pane === undefined
        ? <div className="intelligence-catalog-filters">
          <Segmented
            ariaLabelKey="settings.intelligenceSources.sourceFilterLabel"
            items={props.treeFilters ?? DEFAULT_FILTERS}
            onChange={(value) => props.onFilterChange(value as SourceFilter)}
            resolveText={resolveText}
            value={props.filter} />
        </div>
        : null}
      <SettingsSourceTree
        bare
        /* 「数据源」这屏**平铺不分组**、列全部可见源（灰的也在）；模块分组只留给「采集与数据」的卡片。 */
        flat={props.pane === 'sources'}
        filter={props.pane === 'sources' ? 'all' : props.filter}
        labels={props.treeLabels}
        onFilterChange={props.onFilterChange}
        onSelectProvider={props.onSelectProvider}
        selectedProviderId={props.selectedProviderId}
        view={props.view} />
    </aside>
    <div className="settings-detail-pane intelligence-detail-pane">
      {notices}
      {provider === undefined
        ? null
        : renderDetail(provider)}
    </div>
  </>
}
