import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Modal } from '@platform/ui/components/modal'
import { Popover, helpTrigger } from '@platform/ui/components/popover'

import { formatDashboardChange, DashboardSignalChip } from '../../model/dashboardOpenInterestModel'
import { useDerivativesUi } from '../runtime'
import { positioningNoteKeys } from './positioningNotes'
import type { PositioningPanelText } from './positioningText'

/**
 * 牌子的弹层（2026-12-08 起）：这次读数是什么、这张卡在读什么、口径上哪里容易读错。
 *
 * 从 `PositioningPanel` 抽出来只为一件事：卡头加灯之后那个文件超过体积基线，而弹层
 * 与卡面排布无关（它只读一份牌子读数与几句文案），放在卡面文件里纯属占行。
 *
 * `mi-sample-surface` 挂在弹层根上：弹窗 portal 到 `<body>`，页面根上的门户色板到不了这里，
 * 不带它，`--mi-dashboard-*` 会全部解析成空（资金流那张卡的柱子就这样透明过一次）。
 */
export function PositioningSignalDialog(props: Readonly<{
  open: boolean
  onClose: () => void
  chip: Extract<DashboardSignalChip, { state: 'alert' }>
  /** 分析到哪一步那句白话；空串/未给就整行不画。 */
  analysisSentence?: string
  /** 已按壳层时区格式化好的观测时刻：弹层不自己格式化时间。 */
  observedAt: string
  text: PositioningPanelText
  resolveProductKey: (key: string) => string
  resolveNote: (key: string) => string
}>): React.ReactElement {
  const { signalDetail: SignalDetail } = useDerivativesUi()
  const { chip, text } = props
  return (
    <Modal open={props.open} width="standard"
      ariaLabelKey="pages.intelligence.portal.dashboard.positioning.signalDetailsTitle"
      onClose={props.onClose}
      className="mi-sample-surface mi-positioning-panel__help-modal"
      destroyOnHidden
      resolveText={props.resolveProductKey}>
      <div className="mi-positioning-panel__help-dialog">
        {/* 标题行：标题文字在前、ⓘ 紧跟其后，同一行、间距 4px（用户 2026-11-08 的截图：
            「这个 icon hover 给我放到标题边上不行吗」）。**不许**推到行尾——`space-between`
            与 `margin-left: auto` 会让图标和它解释的文字脱钩。弹层因此改成无头、标题画在正文第一行。 */}
        <div className="mi-positioning-panel__dialog-head">
          <h3 className="mi-positioning-panel__dialog-title">{text.signalDetailsTitle}</h3>
          <Popover lines={positioningNoteKeys.map(labelKey => ({ labelKey }))} resolveText={props.resolveNote}
            trigger={triggerProps => (
              <IconButton {...triggerProps}
                ariaLabelKey="pages.intelligence.portal.dashboard.positioning.helpDetailsLabel"
                icon={Info} resolveText={props.resolveProductKey} size="sm" variant="plain" />
            )} />
        </div>
        <SignalDetail
          id="mi-positioning-signal-detail"
          titleKey="pages.intelligence.portal.dashboard.positioning.signalDetailsTitle"
          rows={[
            // 第一行回答「这次分析到哪一步」：读者点开牌子最先想知道的是分析会不会来。
            ...(props.analysisSentence ? [{ labelKey: 'pages.intelligence.portal.dashboard.signalAnalysis.label', value: props.analysisSentence }] : []),
            // The rule's own words, never its internal id: the reader came to check the reading,
            // not to learn a code name.
            { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsRule', value: text.signalDetailsRuleName },
            { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsWindow', value: text.window15m },
            { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsDrop', value: formatDashboardChange(chip.dropPct) },
            { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsVolume', value: `${chip.volumeMultiple.toFixed(1)}×` },
            { labelKey: 'pages.intelligence.portal.dashboard.positioning.signalDetailsObservedAt', value: props.observedAt }
          ]}
          />
        {/* 这句是说明（这行牌子怎么读），按界面通则收进标题行那颗 ⓘ，不再压在弹层正文末尾。 */}
        {helpTrigger({ text: props.resolveProductKey('pages.intelligence.portal.dashboard.positioning.signalDetailsNote') })}
      </div>
    </Modal>
  )
}
