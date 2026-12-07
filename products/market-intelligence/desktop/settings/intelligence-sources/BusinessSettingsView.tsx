import { ChevronRight, Info } from 'lucide-react'

import { Select, Switch } from 'antd'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { SettingsInfo } from '../settingsInfo'
import { BusinessCardFrequencyRow } from './BusinessCardFrequencyRow'
import { cellRow } from './cellRow'
import { ProcessingEntryRow } from '../../pages/intelligence/ProcessingEntryRow'
import { FrequencyReadout, frequencyReadoutLine, frequencyReadoutText } from './FrequencyReadout'
import { frequencyReadoutView, type SourceCadenceReadout } from './sourceCadence'
import { SOURCE_ROW_TEMPLATES, sourceRowAttributes } from './sourceSettingRows'
import { calendarFeedRegistry } from '../../../service/intelligence/macro-calendar/calendarFeedRegistry'
import {
  cellEnabledOrDefault,
  cellIdOf,
  modulesForBusiness,
  sourceCountForBusiness,
  type DashboardCell,
  type DashboardSourceModule
} from './dashboardSourceModules'
import {
  MACRO_INDICATOR_CARD_KEYS,
  MACRO_INDICATOR_GROUPS
} from '../../../service/intelligence/macro-calendar/macroIndicatorCardGroups'

/**
 * 「业务设置」这一屏：左列三项（看板 / 日历 / 舆情）+ 内容区**只有卡片 / 源名**，没有源详情。
 *
 * 用户 2026-11-10/11 的定稿：
 * - 左列三项用**和来源树同一套行样式**：圆角方形头像位、主文字、下面一行小字副标题、右侧 chevron；
 *   副标题写有用的事实——看板「N 个模块」、日历/舆情「N 个源」，数字从数据层算，不写死。
 * - **看板** = 模块卡片；卡里**一行一个源，行标签是源名**（不再写格名）。
 *   一个格有多个候选源（`美元` 有主源 + 备用源）时，外面再包一层**子卡片**（标题 = 格名），
 *   子卡片里是**互斥**的：一个格同一时刻只用一个源，全关 = 这一格不用。
 * - **日历 / 舆情** = 平铺的源名列表（不分组、不做卡片）。
 * - 任何一项都**不出现源级详情**：没有源名 `<h2>`、测试连接、注册/获取 Key、API Key、健康、高级、
 *   状态词与按钮。
 *
 * 互斥用**每格自己的启停**表达（`cells[cellId]`）：开 B 时同组其它源写 false，不开第二个存储。
 * `selection` 那层留给「选源模型」，这里不写 null——null 在存储里是删键 = 回落默认主源。
 */
/**
 * 四个业务分流。第四项（`coreIndicators`）不是模块卡：它按**指标**列取值源与开关
 * （`(metric_key, provider_id)` 那一层），与卡片齿轮的「预期来源」是两件事。
 */
export type BusinessKey = 'dashboard' | 'calendar' | 'sentiment' | 'coreIndicators'

/**
 * 屏内定位（`focus.sourcesData`）：切到哪个业务、滚到哪张模块卡、标出哪一格。
 * **只作初值**：挂载时用一次，读者自己点走之后不再回拽。
 */
export type BusinessFocus = Readonly<{ business?: BusinessKey; moduleKey?: string; cellId?: string }>

/**
 * 顺序即左侧导航顺序。第四项排在最后：它按指标列源，形态和前三项（按模块卡）不同，
 * 放最后读者不会把它当成「又一组模块」。
 */
const BUSINESS_KEYS: readonly BusinessKey[] = ['dashboard', 'calendar', 'sentiment', 'coreIndicators']

/** 采集预设三档；值来自 schema（`manual | balanced | frequent`），这里只引用不再定义语义。 */
const PRESET_VALUES = ['manual', 'balanced', 'frequent'] as const

/** 同一格的多个候选源：键去掉 `-fallback` 后缀、标题去掉「（备用）」。 */
export type CellGroup = Readonly<{
  key: string
  label: string
  cells: readonly DashboardCell[]
}>

const FALLBACK_SUFFIX = '-fallback'

export function cellGroupsOf(cells: readonly DashboardCell[]): readonly CellGroup[] {
  const groups: CellGroup[] = []
  for (const cell of cells) {
    const baseKey = cell.cellKey.endsWith(FALLBACK_SUFFIX)
      ? cell.cellKey.slice(0, -FALLBACK_SUFFIX.length)
      : cell.cellKey
    const label = cell.label.replace(/（备用）$/, '')
    const found = groups.findIndex((group) => group.key === baseKey)
    if (found === -1) {
      groups.push({ key: baseKey, label, cells: [cell] })
    } else {
      groups[found] = { ...groups[found], cells: [...groups[found].cells, cell] }
    }
  }
  return groups
}

/**
 * 官方源那一张卡里，每行要说清**这个官方源管什么**（用户 2026-11-11：「要能看出 CPI 的官方源、
 * 利率的官方源」）。覆盖口径是读者语言，写在这里一处；官方源加进来时补一行，不写说明长句。
 */
const OFFICIAL_COVERAGE: Readonly<Record<string, string>> = {
  'macro-calendar-fed': '利率决议',
  'macro-calendar-bea': 'GDP / PCE',
  'macro-calendar-bls': 'CPI / 就业'
}

/**
 * 聚合源里再按**提供方**分一层（2026-11-15 读者截图：「这几个怎么没有显示他们对应的源」）。
 *
 * 日历那张「聚合源」卡原本是一排没有归属的行，Narwhal 与 0xRouter 的源混在一起，
 * 读者只能从源名猜是谁给的。提供方不在组件里写：`providerId` / `providerDisplayName` 读
 * `calendarFeedRegistry`，显示名优先用投影给的（`providerNamesBySource`，与源详情同一份）。
 * 两级都取不到时**标题留空**——宁可少一个卡头，也不把 provider id 印给读者。
 */
export type ProviderGroup = Readonly<{ key: string; label: string; cells: readonly DashboardCell[] }>

export function providerGroupsOf(
  cells: readonly DashboardCell[],
  providerNamesBySource?: Readonly<Record<string, string>>
): readonly ProviderGroup[] {
  const feeds = calendarFeedRegistry as Readonly<Record<string, { providerId?: string; providerDisplayName?: string }>>
  const order: string[] = []
  const byProvider = new Map<string, DashboardCell[]>()
  for (const cell of cells) {
    const providerId = feeds[cell.sourceId]?.providerId ?? cell.sourceId
    const bucket = byProvider.get(providerId)
    if (bucket === undefined) {
      byProvider.set(providerId, [cell])
      order.push(providerId)
    } else {
      bucket.push(cell)
    }
  }
  return order.map((providerId) => {
    const group = byProvider.get(providerId)!
    const first = group[0]!
    const label = providerNamesBySource?.[first.sourceId] ?? feeds[first.sourceId]?.providerDisplayName ?? ''
    return { key: `provider:${providerId}`, label, cells: group }
  })
}

/** 日历按 feed 的 `owner` 分官方 / 聚合；舆情只有一张。判据来自注册表，不在组件里写源 id。 */
export function otherBusinessGroups(
  business: BusinessKey,
  resolveText: (key: string) => string
): readonly CellGroup[] {
  if (business === 'dashboard') return []
  const cells = modulesForBusiness(business).flatMap((module) => module.cells)
  if (business !== 'calendar') return [{ key: business, label: '', cells }]
  const isOfficial = (sourceId: string): boolean =>
    (calendarFeedRegistry as Readonly<Record<string, { owner?: string }>>)[sourceId]?.owner === 'official'
  const groups: CellGroup[] = [
    { key: 'official', label: resolveText('settings.intelligenceSources.calendarGroups.official'), cells: cells.filter((cell) => isOfficial(cell.sourceId)) },
    { key: 'aggregate', label: resolveText('settings.intelligenceSources.calendarGroups.aggregate'), cells: cells.filter((cell) => !isOfficial(cell.sourceId)) }
  ]
  return groups.filter((group) => group.cells.length > 0)
}

export function BusinessSettingsView(props: {
  /** 顶部那条筛选页签（由宿主给）：业务设置下**常显**在左列最上面，和三项列表是上下两层。 */
  tabs?: React.ReactNode
  business: BusinessKey
  onBusinessChange: (business: BusinessKey) => void
  /** 源 id → 读者看到的名字（来自产品文案，不在组件里写源名）。 */
  sourceNames: Readonly<Record<string, string>>
  /** 名字取不到时的第二层：源 → 它所属 provider 的显示名。
   *
   * **任何情况下不许把源 id 印给读者**（2026-11-13 读者看到 `macro-calendar-narwhal-…` 挤在卡片里）。
   * 两层都取不到就不渲染这一项，而不是退到 id。
   */
  providerNamesBySource?: Readonly<Record<string, string>>
  resolveText: (key: string) => string
}): React.ReactElement {
  const nameOf = (sourceId: string): string | undefined =>
    props.sourceNames[sourceId] ?? props.providerNamesBySource?.[sourceId]
  const labelOf = (key: string): string => props.resolveText(`settings.intelligenceSources.businessTabs.${key}`)
  const subtitleOf = (business: BusinessKey): string => {
    // 数字来自数据层：模块数读模块清单，源数读去重后的源集合——删掉一个源，这里跟着变。
    /* 三种量词，各说各的：模块 / 源 / 项指标。第四项配的是指标，写成「N 个源」会让读者以为这里能接数据源。 */
    /* 核心指标那一项报**两个数**（组数 · 指标数），两个都从分组表派生，不写死 3 / 12。 */
    if (business === 'coreIndicators') {
      return props.resolveText('settings.intelligenceSources.businessSubtitle.coreIndicators')
        .replace('{groups}', String(MACRO_INDICATOR_GROUPS.length))
        .replace('{indicators}', String(MACRO_INDICATOR_CARD_KEYS.length))
    }
    const template = business === 'dashboard'
      ? props.resolveText('settings.intelligenceSources.businessSubtitle.modules')
      : props.resolveText('settings.intelligenceSources.businessSubtitle.sources')
    const count = business === 'dashboard'
      ? modulesForBusiness(business).length
      : sourceCountForBusiness(business)
    return template.replace('{count}', String(count))
  }
  /* 只交出**列表本体**：页签条与外层两栏归 `SourcesSettingsPane`（切 tab 不重挂载页签）。 */
  void nameOf
  return <div className="intelligence-catalog-list">
      <div className="business-settings__nav">
      {/* 与来源树同一套行：头像位 + 主文字 + 副标题 + 右侧 chevron；选中态沿用树里那个类。 */}
      {BUSINESS_KEYS.map((key) => <button
        aria-current={props.business === key ? 'true' : undefined}
        className={`intelligence-provider-row${props.business === key ? ' selected' : ''}`}
        key={key}
        onClick={() => props.onBusinessChange(key)}
        type="button">
        <span className="intelligence-source-avatar" aria-hidden="true">{labelOf(key).slice(0, 1)}</span>
        <span className="intelligence-provider-main">
          <strong>{labelOf(key)}</strong>
          <small>{subtitleOf(key)}</small>
        </span>
        <span className="intelligence-provider-state">
          <ChevronRight aria-hidden="true" size={13} />
        </span>
      </button>)}
      </div>
  </div>
}

/** 右内容区：卡片 / 平铺源名。没有源级详情。 */
export { BusinessCardFrequencyRow, cellRow }

export function BusinessSettingsContent(props: {
  business: BusinessKey
  sourceNames: Readonly<Record<string, string>>
  /** 见 `BusinessSettingsView`：名字取不到时的第二层，绝不退到源 id。 */
  providerNamesBySource?: Readonly<Record<string, string>>
  resolveText: (key: string) => string
  /**
   * 格级启停：**注入接口**，真实存储在存储线那边。只回显式写过的格；
   * 缺键的默认值由这一层按行语义定——主源默认开、备用行默认关（用户 2026-11-11：
   * 同一格同一时刻只有一个源在用，所以备用源不该默认为开）。
   */
  isCellEnabled?: (cellId: string) => boolean | undefined
  onCellToggle?: (cellId: string, enabled: boolean) => void
  /** 源自己的采集开关（投影值）；`false` = 这一项背后的源没开 → 不可编辑、红辉光、点击跳配置页。 */
  isSourceEnabled?: (sourceId: string) => boolean | undefined
  /** 未开启的项点击后跳到那个源的配置页（宿主实现切屏与选中）。 */
  onOpenSourceConfig?: (sourceId: string) => void
  /**
   * 舆情业务右边那张入口卡：打开配置抽屉的「内容处理」屏（宿主给的现成回调）。
   * 不给就**不渲染这张卡**——不留一个点了没反应的入口。
   */
  onOpenProcessingSettings?: () => void
  /**
   * 每源当前的采集预设（只含**可配置且已启用**的源）：值来自那份 profile 投影，
   * 与详情读同一处；未启用 / 待接入 / 不可用 / 无采集的源不出现这一行。
   */
  presets?: Readonly<Record<string, string>>
  /** 写回一个源的预设；由宿主注入 `updateSourceProfile`（按源单字段 patch，不是整份回写）。 */
  onPresetChange?: (sourceId: string, preset: string) => void
  /**
   * 节奏由产品内置、不能在这里调的已启用源（产品自有作业 / 没有通用采集器）。
   * 这一行**照样占位**：写「内置频率」这个值，不画下拉——画成禁用控件就是假控件（用户 2026-11-12）。
   * 具体周期不在组件里写死：没有真实排期读口就不编数字。
   */
  builtinCadence?: ReadonlySet<string>
  /**
   * 「当前间隔 / 下次采集」的读数（按源索引，来自 `listSchedules()` 的只读投影）。
   *
   * 只给可调的那一行用；`cadenceAvailable === false` 表示这一批排期没读到——那时不画读数，
   * 原因进同一颗 ⓘ（读不到 ≠ 0 ≠ 没有排期）。
   */
  cadence?: Readonly<Record<string, SourceCadenceReadout>>
  cadenceAvailable?: boolean
}): React.ReactElement {
  const nameOf = (sourceId: string): string | undefined =>
    props.sourceNames[sourceId] ?? props.providerNamesBySource?.[sourceId]
  const titleKey = `settings.intelligenceSources.businessTabs.${props.business}`
  /* 频率读数里的「下次」按读者设置时区显示；格式化只在这里取一次。 */
  const timeZone = useShellTimeZone()
  const renderCell = (
    moduleId: string,
    cell: DashboardCell,
    siblings: readonly string[],
    labelOverride?: string
  ): React.ReactElement | null => {
    const cellId = cellIdOf(moduleId, cell)
    const label = labelOverride ?? nameOf(cell.sourceId)
    /* 两层名字都取不到 → 这一项不渲染。宁可少一行，也不把源 id 印给读者。 */
    if (label === undefined) return null
    return cellRow({
      cellId,
      enabled: cellEnabledOrDefault(props.isCellEnabled?.(cellId), cell.fallback === true),
      label,
      resolveText: props.resolveText,
      siblings,
      sourceId: cell.sourceId,
      ...(props.isSourceEnabled === undefined ? {} : { sourceEnabled: props.isSourceEnabled(cell.sourceId) }),
      ...(props.onCellToggle === undefined ? {} : { onCellToggle: props.onCellToggle }),
      ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig }),
      ...(props.presets?.[cell.sourceId] === undefined || props.onPresetChange === undefined
        ? {}
        : {
          preset: props.presets[cell.sourceId],
          onPresetChange: (next: string) => props.onPresetChange!(cell.sourceId, next)
        }),
      ...(props.builtinCadence?.has(cell.sourceId) === true ? { builtinCadence: true } : {}),
      /* 按需读的格：第二行不画频率控件，只写一句「画图时才读取」（数据在模块表里声明）。 */
      ...(cell.onDemand === true ? { onDemand: true } : {}),
      ...(props.cadence?.[cell.sourceId] === undefined ? {} : { cadence: props.cadence[cell.sourceId] }),
      ...(props.cadenceAvailable === false ? { cadenceUnavailable: true } : {}),
      timeZone,
    })
  }
  return <div className="intelligence-detail-scroll">
    <div className="business-settings__content" data-business-content={props.business}>
      {/* 内容区页头：只写当前业务名，不写副标题、不写「共 N 个」这类统计（用户 2026-11-11）。 */}
      <h3 className="intelligence-section-title">{props.resolveText(titleKey)}</h3>
      {props.business === 'dashboard'
        ? <div className="business-module-grid">
          {modulesForBusiness('dashboard').map((module) => {
            /* 模块卡也自适应（用户 2026-11-11）：占几列 = 卡里各数据卡片占列之和（上限 3）。
               所以「政策路径」「恐惧与贪婪」这种只有一个源的模块并排成一行，
               内部有 3 个（或更多）源的模块独占一整行。 */
            const span = Math.min(
              cellGroupsOf(module.cells).reduce((sum, group) => sum + Math.min(group.cells.length, 3), 0),
              3
            )
            return <section
              className="business-card"
              data-business-card={module.id}
              key={module.id}
              style={{ ['--module-span' as string]: span }}>
              <div className="business-card__title">{props.resolveText(module.labelKey)}</div>
              <div className="business-cell-grid">
              {/* 两层卡片（用户 2026-11-11）：第一层是模块卡（上面那个 `business-card`），
                  第二层是「数据卡片」——一个格一张卡（`美元`、`纳指`…），卡里放有开关的源项。
                  第二层卡片并排，一行至少 3 张（`grid-template-columns: repeat(3, …)`）。 */}
              {cellGroupsOf(module.cells).map((group) => <div
                className="business-cell"
                data-business-cell-card={group.key}
                data-cell-thin={group.cells.every((cell) => (props.isCellEnabled?.(cellIdOf(module.id, cell)) ?? cell.fallback !== true) === false) ? 'true' : 'false'}
                /* 自适应排布（用户 2026-11-11）：一个格占「源项个数」列，最多 3 列。
                   所以 1 个源的数据卡片占 1/3、2 个源占 2/3——纳指（1 个）能和美元（2 个）并进同一行；
                   放不下时网格自己换行，不做强行合并。 */
                style={{ ['--cell-span' as string]: Math.min(group.cells.length, span) }}
                key={group.key}>
                <div className="business-cell__title">{group.label}</div>
                <div
                  className="business-cell__items"
                  style={{ ['--cell-items' as string]: Math.min(group.cells.length, span) }}>
                  {group.cells.map((cell) => renderCell(
                    module.id,
                    cell,
                    group.cells.filter((other) => other !== cell).map((other) => cellIdOf(module.id, other))
                  ))}
                </div>
              </div>)}
              </div>
            </section>
          })}
        </div>
        : null}
      {props.business === 'dashboard'
        ? null
        : <section className="business-card" data-business-card={props.business}>
          {/* 日历 / 舆情也是两层卡片（用户 2026-11-11）：模块卡里放第二层数据卡片。
              日历按 `calendarFeedRegistry` 的 `owner` 分「官方源 / 聚合源」两张卡；
              舆情只有一张卡（标题留空，卡头已经写了业务名）。 */}
          <div className="business-cell-grid">
            {otherBusinessGroups(props.business, props.resolveText).map((group) => <div
              className="business-cell"
              data-business-cell-card={group.key}
              key={group.key}
              style={{ ['--cell-span' as string]: Math.min(group.cells.length, 3) }}>
              {group.label === '' ? null : <div className="business-cell__title">{group.label}</div>}
              {group.key === 'official'
                /* 官方源那张卡下面还有一层「管什么」的卡：`CPI / 就业`、`利率决议`、`GDP / PCE`，
                   每一张里面才是源名 + 开关（用户 2026-11-11）。 */
                ? <div className="business-topic-grid">
                  {group.cells.map((cell) => <div
                    className="business-topic"
                    /* 主题卡按自己的名字认，不用 cellId：同一主题下以后可能不止一个源。 */
                    data-business-topic-card={OFFICIAL_COVERAGE[cell.sourceId] ?? cell.sourceId}
                    key={cell.cellKey}>
                    <div className="business-topic__title">{OFFICIAL_COVERAGE[cell.sourceId] ?? nameOf(cell.sourceId) ?? ''}</div>
                    <div className="business-cell__items">
                      {renderCell(modulesForBusiness(props.business)[0]?.id ?? props.business, cell, [])}
                    </div>
                  </div>)}
                </div>
                : props.business === 'calendar'
                  /* 聚合源再按提供方分一层（2026-11-15）：一张「0xRouter」卡里三行、一张「Narwhal」卡里三行，
                     读者才知道这三条是哪家的源。标题取投影里的提供方显示名，取不到就只画卡不画标题。 */
                  ? <div className="business-topic-grid">
                    {providerGroupsOf(group.cells, props.providerNamesBySource).map((provider) => <div
                      className="business-topic"
                      data-business-provider-card={provider.key}
                      key={provider.key}>
                      {provider.label === ''
                        ? null
                        : <div className="business-topic__title">{provider.label}</div>}
                      {/* 提供方卡比「聚合源」那张窄，所以卡里的行**竖排**（不传 `--cell-items`，
                          它默认 1 列）：三条源各占一行，名字与开关都不会被挤扁。 */}
                      <div className="business-cell__items">
                        {provider.cells.map((cell) => renderCell(
                          modulesForBusiness(props.business)[0]?.id ?? props.business,
                          cell,
                          []
                        ))}
                      </div>
                    </div>)}
                  </div>
                  : <div
                    className="business-cell__items"
                    style={{ ['--cell-items' as string]: Math.min(group.cells.length, 3) }}>
                    {group.cells.map((cell) => renderCell(
                      modulesForBusiness(props.business)[0]?.id ?? props.business,
                      cell,
                      []
                    ))}
                  </div>}
            </div>)}
          </div>
          {/* 舆情卡内部、四个源之后的一行收尾（用户 2026-11-11 改判：不再是网格里的小卡）：
              整行可点 → 配置抽屉「内容处理」屏。只在舆情业务、且宿主给了入口时出现。 */}
          {props.business === 'sentiment' && props.onOpenProcessingSettings !== undefined
            ? <ProcessingEntryRow onOpen={props.onOpenProcessingSettings} />
            : null}
        </section>}
    </div>
  </div>
}

/**
 * 卡片里的一行：**行标签是源名** + 行尾的格级开关。
 *
 * 这一行是**纯行**：没有 `onClick`、不是 `<button>`、没有 `role`/`tabIndex`（用户 2026-11-11 取消点击跳转）。
 * 开关管的是「这一格的这个源用不用」，与源自己的采集开关无关；关掉时整行次要化（不隐藏）。
 *
 * **互斥**：同组（同一格）里开一个、其余自动关——一次事件内把同组其它源写 false，
 * 不在界面留「两个源同时开着」的中间态。全关 = 这一格不用。
 */
/**
 * 一条源项行（看板与核心指标**共用这一份**）。
 *
 * 导出它是因为「照抄页面」的正确做法是抄**渲染函数**，不是抄 class 名：
 * 两边各写一遍时，整行可点、源没开就不画频率行、开关与名字的交互这三件必然长歪
 * （2026-11-14 用户第三次说「直接复用组件那么难吗」）。
 */
