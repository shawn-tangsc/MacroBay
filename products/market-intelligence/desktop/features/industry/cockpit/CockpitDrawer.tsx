import { MiSideDrawer } from '../../../pages/intelligence/MiSideDrawer'
import { CockpitDrawerText } from './cockpitText'

import './cockpitDrawer.css'

/**
 * 合约驾驶舱抽屉（2026-12-08 第 1 阶段：壳 + 开合）。
 *
 * 三条口径来自技术文档第三版 §4.2，不重新设计：
 * - 走既有侧抽屉壳 `MiSideDrawer`（**inline** 档：有遮罩、遮罩下内容 inert、Esc 与关闭键都能关）；
 * - 宽度是**这一个实例**的事（800），不改壳的默认 520；
 * - 挂在看板布局根（与卡片同级），不挂在卡片里——挂进卡片会把自己也 inert 掉。
 *
 * 这一阶段只有壳与页头：资产、as-of、关闭。内容骨架（关键数字条 + 三张放大图 + 口径与来源）
 * 在第 3 阶段填进 `children`，数据在第 4 阶段接；在那之前正文是空的，不写占位废话。
 */
export type CockpitDrawerProps = Readonly<{
  text: CockpitDrawerText
  asset: 'btc' | 'eth'
  /** 读数时刻（与卡面同一份）；没有就整段不写。 */
  asOf?: string
  /** 关闭后焦点回到哪里（卡片那一行的入口按钮）。 */
  returnFocusTo?: HTMLElement | null
  onClose: () => void
}>

export const cockpitDrawerWidthPx = 800

export function CockpitDrawer(props: CockpitDrawerProps): React.JSX.Element {
  const assetKey = props.asset === 'eth' ? props.text.assetEth : props.text.assetBtc
  return (
    <MiSideDrawer
      title={props.text.title}
      widthPx={cockpitDrawerWidthPx}
      meta={<>
        <span>{props.text.assetLabel.replace('{asset}', assetKey)}</span>
        {props.asOf === undefined ? null : <span>{props.text.asOfLabel.replace('{time}', props.asOf)}</span>}
      </>}
      onClose={props.onClose}
      {...(props.returnFocusTo === undefined ? {} : { returnFocusTo: props.returnFocusTo })}
    >
      <div className="mi-cockpit-drawer__body" data-cockpit-drawer-body="1" />
    </MiSideDrawer>
  )
}
