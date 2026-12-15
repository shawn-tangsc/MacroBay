import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { RefreshCw } from 'lucide-react'

import { Segmented } from '@platform/ui/components/segmented'
import { StateView } from '@platform/ui/components/state'
import { LoadingState } from '@platform/ui/components/loading'
import { IconButton } from '@platform/ui/components/icon-button'
import { helpTrigger } from '@platform/ui/components/popover'
import { CardStatusLight } from '@platform/ui/components/card-status-light'
import { STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state/stateViewText'

import type { MacroRatesSnapshotView } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import { tradingSessionsBehind } from '../../../../service/intelligence/macro-calendar/tradingDayCalendar'
import { UstCurveChart } from './UstCurveChart'
import {
  buildUstCurve, buildUstRows, ustChangeWindows, ustCurveRanges, ustHasAnyReading, ustHasCurveLines,
  ustTenors,
  type UstChangeWindow, type UstCurveMode, type UstCurveRange, type UstRow, type UstRowId
} from './ustCurveModel'
import { ustRowLinks, type UstRowLink } from './ustRowLinks'
import './ustYieldCurve.css'

const KEY = 'pages.intelligence.portal.dashboard.ustCurve'

/**
 * 国债收益率 · 日频：左边一张九行数字表（最新 + 1 日/1 周/1 月/1 年，变化一律 bp），右边五条期限的曲线。
 *
 * 一张卡只读**一份**快照：表的四列和图上的四条窗口都是同一批 `window` 的切片，不新开查询。
 * 价差（bp、另一根轴）与实际利率（另一个市场）只留在表里——它们不进曲线。
 *
 * 六态 + 部分态：整块读不到/没启用/空走平台 `StateView`（句子来自平台，不在这里造）；
 * 单条缺只影响那一行，图少画一条。
 */
export type UstYieldCurveCardProps = Readonly<{
  snapshot?: MacroRatesSnapshotView
  state: 'loading' | 'ready' | 'unavailable'
  /** FRED 利率源被读者关掉：整卡说「没启用」，不是「读不到」。 */
  sourceDisabled?: boolean
  resolveText: (key: string) => string
  /** 契约承认的序列；默认取公开契约那一份。用例用它钉「未接入」与「暂时读不到」的区别。 */
  admittedSeriesIds?: readonly string[]
  /** 重读同一份快照。`error` 与 `disabled` 两个整块状态都要求动作，所以这里是必填而不是可选。 */
  onRefresh: () => void
  /** 去启用 FRED 利率源；同上，`disabled.target-disabled` 要求动作。 */
  onEnableSource: () => void
  /** 九行行名各自打开哪一页；默认取 `ustRowLinks`。用例注入一张缺项的表验「退化成纯文字」。 */
  rowLinks?: Readonly<Record<UstRowId, UstRowLink>>
}>

export function UstYieldCurveCard({
  snapshot, state, sourceDisabled = false, resolveText, admittedSeriesIds, onRefresh, onEnableSource,
  rowLinks = ustRowLinks
}: UstYieldCurveCardProps): ReactElement {
  const [range, setRange] = useState<UstCurveRange>('3m')
  // 默认看「起点归一」（用户 2026-11-24）：进来先看五条线相对窗口起点怎么走，收益率仍可切换。
  // 只是默认值，不持久化——用户要的不是「记住上次选择」。
  const [mode, setMode] = useState<UstCurveMode>('normalized')
  const copy = (key: string): string => resolveText(`${KEY}.${key}`)

  const rows = useMemo(() => buildUstRows({ snapshot, ...(admittedSeriesIds === undefined ? {} : { admittedSeriesIds }) }),
    [snapshot, admittedSeriesIds])
  const curve = useMemo(() => buildUstCurve({ rows, range, mode }), [rows, range, mode])

  /**
   * 警告灯的四档（用户 2026-12-09：每张模块卡名字后面都要有）——**按卡的真实状态算**，不拍：
   * 源没启用 / 还在读 → `muted`（这时候没有可判断的东西）；整块读不到 → `bad`；
   * 读到了但是空、或者最新一条落后两个交易日以上（源停更）→ `warn`；正常 → `ok`。
   *
   * 「落后」判据与曲线触发那条同一条：FRED 是 T+1 发布，落后一个交易日是正常的，两个才算没按节拍发。
   */
  const readings = snapshot?.state === 'available' ? snapshot.readings : []
  const newestPeriod = readings.map((reading) => reading.period).sort().at(-1)
  const behind = newestPeriod === undefined || snapshot?.state !== 'available'
    ? undefined
    : tradingSessionsBehind(`${newestPeriod}T00:00:00.000Z`, snapshot.asOf)
  const tone = sourceDisabled ? 'muted'
    : state === 'unavailable' ? 'bad'
      : state === 'loading' || snapshot === undefined ? 'muted'
        : readings.length === 0 || (behind ?? 0) >= 2 ? 'warn'
          : 'ok'

  const title = <div className="mi-ust__head">
    <div className="mi-ust__heading">
      <h3>{copy('title')}</h3>
      {/* 卡名 → ⓘ 4（heading 的 gap）→ 灯 6（这一组的 gap）；右槽仍是刷新那颗。 */}
      <span className="mi-ust__status">
        {helpTrigger({ text: copy('info') })}
        <CardStatusLight tone={tone} ariaLabelKey={`ui.cardStatus.${tone}`} resolveText={resolveText} />
      </span>
    </div>
    <IconButton
      ariaLabelKey={`${KEY}.refresh`}
      icon={RefreshCw}
      size="md"
      variant="plain"
      resolveText={resolveText}
      onSelect={onRefresh} />
  </div>

  const section = (body: ReactElement | ReactElement[], whole = false): ReactElement =>
    <section className="mi-ust" data-region="ust" aria-label={copy('title')}>
      {title}
      <div className="mi-ust__body" {...(whole ? { 'data-whole': 'true' } : {})}>{body}</div>
    </section>

  if (sourceDisabled) {
    return section(<StateView
      state="disabled"
      reasonCode="target-disabled"
      resolveText={resolveText}
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.enable, onSelect: onEnableSource }} />, true)
  }
  if (state === 'loading' && !ustHasAnyReading(rows)) {
    // 整卡转圈只在**一条读数都还没有**时成立：没有行可画，画空表等于说「数据就是空的」。
    return section(<LoadingState label={copy('loading')} minHeight={240} />, true)
  }
  if (state === 'unavailable') {
    return section(<StateView
      state="error"
      reasonCode="unreadable"
      resolveText={resolveText}
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRefresh }} />, true)
  }
  if (!ustHasAnyReading(rows)) {
    // 七条序列一条都没有：整卡空态，不画一张九行都写「未接入」的表（那只是噪音）。
    return section(<StateView state="empty" reasonCode="not-yet" resolveText={resolveText} />, true)
  }

  return section([
    <div className="mi-ust__table-col" key="table">
      <UstTable rows={rows} copy={copy} links={rowLinks} />
    </div>,
    <div className="mi-ust__chart-col" key="chart">
      <div className="mi-ust__chart-tools">
        <span className="mi-ust__control">
          {/* 这里原来写着「纵轴」两个字：右边就是「收益率 / 起点归一」，已经说清这组切换的是什么，
              用户 2026-11-24 判它是废话。删的是这处渲染，文案键 `axisLabel` 先留在表里。 */}
          <Segmented
            items={[
              { value: 'level', labelKey: 'pages.intelligence.portal.dashboard.ustCurve.mode.level' },
              { value: 'normalized', labelKey: 'pages.intelligence.portal.dashboard.ustCurve.mode.normalized' }
            ]}
            value={mode}
            onChange={(value) => setMode(value === 'normalized' ? 'normalized' : 'level')}
            ariaLabelKey={`${KEY}.modeAria`}
            resolveText={resolveText} />
        </span>
        <span className="mi-ust__control">
          <span className="mi-ust__control-label">{copy('curveLabel')}</span>
          <Segmented
            items={ustCurveRanges.map((entry) => ({ value: entry.id, labelKey: entry.labelKey }))}
            value={range}
            onChange={(value) => {
              const next = ustCurveRanges.find((entry) => entry.id === value)
              if (next) setRange(next.id)
            }}
            ariaLabelKey={`${KEY}.periodAria`}
            resolveText={resolveText} />
        </span>
      </div>
      {state === 'loading'
        // 快照已有行、但这一轮还没读完：只让图区等。表里的九行是已经拿到的真实读数，不跟着一起藏。
        ? <LoadingState label={copy('loading')} minHeight={200} />
        : !ustHasCurveLines(curve)
          // 五个期限全缺、但表里还有数（实际利率/通胀补偿）：只替换图这一块，表照留。
          ? <StateView state="empty" reasonCode="not-yet" resolveText={resolveText} />
          : <UstCurveChart
            view={curve}
            mode={mode}
            ariaLabel={copy(mode === 'level' ? 'ariaLevel' : 'ariaNormalized')}
            format={{
              level: (value) => percent(copy, value, 2),
              bp: (value) => basisPoints(copy, value),
              monthDay: (period) => period.slice(5),
              fullDay: (period) => period,
              tenor: (id) => copy(`rows.${id}`)
            }} />}
    </div>
  ])
}

function UstTable({ rows, copy, links }: Readonly<{
  rows: readonly UstRow[]
  copy: (key: string) => string
  links: Readonly<Record<UstRowId, UstRowLink>>
}>): ReactElement {
  // 行内不再写「截至 …」（用户 2026-11-24：那行小字把别的内容挤掉，新鲜度在卡片底部那行说就够了）。
  return <table className="mi-ust__table" aria-label={copy('tableAria')}>
    <colgroup>
      <col className="mi-ust__col-name" /><col className="mi-ust__col-latest" />
      <col className="mi-ust__col-window" /><col className="mi-ust__col-window" />
      <col className="mi-ust__col-window" /><col className="mi-ust__col-window" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col" rowSpan={2} className="mi-ust__is-left">{copy('colName')}</th>
        <th scope="col" rowSpan={2}>{copy('colLatest')}</th>
        <th scope="colgroup" colSpan={4}>{copy('colChange')}</th>
      </tr>
      <tr>{ustChangeWindows.map((entry) => <th scope="col" key={entry.id}>{copy(entry.labelKey)}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((row) => <tr key={row.id} {...(row.block ? { 'data-block': 'true' } : {})}>
        <th scope="row">
          <UstRowName row={row} name={copy(row.labelKey)} copy={copy} links={links} />
        </th>
        {row.availability.state === 'values'
          ? <>
            <td>{row.availability.latest.kind === 'basis-points'
              ? basisPoints(copy, row.availability.latest.value)
              : percent(copy, row.availability.latest.value, 2)}</td>
            {ustChangeWindows.map((entry) => <ChangeCell
              key={entry.id}
              bp={row.availability.state === 'values' ? row.availability.changes[entry.id as UstChangeWindow] : null}
              copy={copy} />)}
          </>
          : row.availability.state === 'gap'
            ? <GapCells gap={row.availability.gap} copy={copy} />
            : <td className="mi-ust__row-state" colSpan={5}>
              {row.availability.state === 'not-connected' ? copy('notConnected') : copy('unreadableOne')}
            </td>}
      </tr>)}
    </tbody>
  </table>
}

/**
 * 行名。九行**全部**可点，包括「未接入」和「暂时读不到」那两行——点开是去外面看行情，与本地这次
 * 有没有读到数无关，所以这里不看 `availability`，也不加 `aria-disabled`、不变色、不挂「不可用」样式。
 *
 * 锚点只包名字文字，不外扩到整格/整行：整行可点会让「这一格是链接」和「这一行是控件」混在一起。
 */
function UstRowName({ row, name, copy, links }: Readonly<{
  row: UstRow
  name: string
  copy: (key: string) => string
  links: Readonly<Record<UstRowId, UstRowLink>>
}>): ReactElement {
  // 表项在类型上一定存在（`Record<UstRowId, …>` 由编译器兜住九行一个不少）。真拿到空值时名字退成
  // 纯文字：不猜 URL、不退回搜索页——那种链接点过去一定不是读者要找的那条数。
  const link: UstRowLink | undefined = links[row.id]
  if (link === undefined) return <>{name}</>
  return <a
    className="mi-ust__row-link"
    href={link.url}
    // 外链走法沿用全仓先例：`_blank` 让点击成为一次「开新窗口」请求，主窗 handler 一律 deny 并交给宿主
    // openExternal；这里不 window.open、也不在本窗口跳转（会把应用本身导航走）。`noreferrer` 已隐含 noopener。
    target="_blank"
    rel="noreferrer"
    aria-label={copy('rowLinkAria').replace('{tenor}', name).replace('{venue}', copy(link.venueLabelKey))}>{name}</a>
}

function ChangeCell({ bp, copy }: Readonly<{ bp: number | null; copy: (key: string) => string }>): ReactElement {
  if (bp === null) {
    // 窗口不够：这是「还没有这么久的历史」，不是 0；原因进可访问名，格内只留破折号。
    return <td data-unavailable="true" aria-label={copy('dashShort')} title={copy('dashShort')}>{copy('dash')}</td>
  }
  return <td data-direction={String(Math.sign(bp))}>{signed(copy, bp)}</td>
}

function GapCells({ gap, copy }: Readonly<{ gap: Readonly<{ kind: 'leg-missing'; legKey: string }> | Readonly<{ kind: 'dates-differ' }>; copy: (key: string) => string }>): ReactElement {
  const reason = gap.kind === 'leg-missing'
    ? copy('dashLegMissing').replace('{leg}', copy(gap.legKey))
    : copy('dashLegsDiffer')
  return <>{[0, 1, 2, 3, 4].map((index) => (
    <td key={`gap-${index}`} data-unavailable="true" aria-label={reason} title={reason}>{copy('dash')}</td>
  ))}</>
}

/** 收益率：两位小数 + `%`，模板在文案表里。 */
function percent(copy: (key: string) => string, value: number, digits: number): string {
  return copy('templates.percent').replace('{value}', value.toFixed(digits))
}

/** 基点：整数，带符号；比例里不带方向词，符号自己说得清。 */
function basisPoints(copy: (key: string) => string, value: number): string {
  return copy('templates.basisPoints').replace('{value}', signed(copy, Math.round(value)))
}

function signed(copy: (key: string) => string, value: number): string {
  if (value === 0) return copy('signs.zero')
  return value > 0 ? `${copy('signs.plus')}${value}` : `${copy('signs.minus')}${Math.abs(value)}`
}

export { ustTenors }
