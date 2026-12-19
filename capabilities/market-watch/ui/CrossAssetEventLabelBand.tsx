import type { RefObject } from 'react'

import type { CrossAssetEventLine } from './crossAssetEventLines'
import { eventLabelBandHeight, EVENT_LABEL_ROW_PX, type EventLabelPlacement } from './crossAssetEventLabelLayout'

/**
 * 绘图区上方那条带子：放事件名字（用户 2026-11-28 定——名字画在曲线上就会盖住走势）。
 *
 * 带子按用到的行数长高，一点曲线都不挡；每块名字居中在自己那条竖线正上方，第一格/最后一格往里让，
 * 相邻两块有交叠就上下叠一行（`placeEventLabels` 的产物直接给进来）。名字是**控件**（可聚焦、点了
 * 打开事件详情），曲线区里的那条竖线只是标记，不再单独接指针——一件事一个入口。
 *
 * 抽成组件的理由：`CrossAssetReturnChart` 已顶到 500 行上限，而这一块是自成一体的 Presentational
 * 结构，搬出来不动任何行为。
 */
export function CrossAssetEventLabelBand({ drawnEvents, placements, text, formatTime, onSelectEvent, bandRef }: Readonly<{
  drawnEvents: readonly Readonly<{ line: CrossAssetEventLine }>[]
  placements: readonly EventLabelPlacement[]
  text: Readonly<{ eventLine: string; eventLineIdentityUnconfirmed: string; eventLineSeparator: string }>
  /** 完整时刻（带秒）：读屏名要说清是哪一条。 */
  formatTime: (instant: string, precision: 'second') => string
  onSelectEvent?: (line: CrossAssetEventLine) => void
  bandRef: RefObject<HTMLDivElement | null>
}>): React.ReactElement {
  return <div ref={bandRef} className="mi-cross-asset__event-labels"
    data-cross-asset-event-labels
    style={{ height: `${eventLabelBandHeight(placements)}px` }}>
    {drawnEvents.map(({ line }, index) => {
      const placement = placements[index]
      /**
       * 读屏名：合并成一个族名以后，那一分钟里的几条测度在带上没有入口了，所以这里要把**全部测度名**
       * 念出来（列名字、不列数字）。分隔符用文案给的那一个，英文界面不会出现顿号。
       */
      const members = line.memberTitles.length > 1 && line.memberTitles.join(text.eventLineSeparator) !== line.label
        ? ` · ${line.memberTitles.join(text.eventLineSeparator)}`
        : ''
      return <button
        aria-label={`${text.eventLine} ${formatTime(new Date(line.atMs).toISOString(), 'second')}：${line.label}${members}${line.identityUnconfirmed ? ` · ${text.eventLineIdentityUnconfirmed}` : ''}`}
        className="mi-cross-asset__event-label"
        data-event-line={line.atMs}
        data-event-label={line.label}
        data-kind={line.kind === 'expiry' ? 'expiry' : 'release'}
        data-row={placement?.row ?? 0}
        data-identity={line.identityUnconfirmed ? 'unconfirmed' : 'confirmed'}
        data-published={line.published ? 'true' : 'false'}
        key={line.atMs}
        onClick={() => onSelectEvent?.(line)}
        style={{ left: `${placement?.centerPx ?? 0}px`, top: `${(placement?.row ?? 0) * EVENT_LABEL_ROW_PX}px` }}
        type="button"
      >{line.label}</button>
    })}
  </div>
}
