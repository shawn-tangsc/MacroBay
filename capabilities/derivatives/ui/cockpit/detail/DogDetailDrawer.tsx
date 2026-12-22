import type { CSSProperties, ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { Segmented } from '@platform/ui/components/segmented'

import { useDerivativesText } from '../../../i18n'
import { DogDetailProvider, useDogDetail, type DogDetailContentProps } from './DogDetailContext'
import { DogDetailMain } from './DogDetailMain'
import { useDogDetailContainerFit } from './DogDetailPage'
import type { DogDetailFit } from './dogDetailModel'

import './dogDetail.css'
import '../../positioning/PositioningPanel.css'
import '../cockpitDrawer.css'
import './dogDetailExtra.css'

export type DogDetailDrawerProps = DogDetailContentProps & Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

function varsOf(fit: DogDetailFit): CSSProperties {
  return {
    '--zd-dw': `${fit.dw}px`,
    '--zd-dh': `${fit.dh}px`,
    '--zd-s': String(fit.scale)
  } as CSSProperties
}

/** 抽屉头右端的必要控件：资产切换（与页面同一份状态、同一份内容）。 */
function DogDetailDrawerActions(): ReactElement {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  return (
    <Segmented
      items={[{ value: 'btc', labelKey: 'cockpit.assetBtc' }, { value: 'eth', labelKey: 'cockpit.assetEth' }]}
      value={readings.asset}
      onChange={(next) => { readings.setAsset(next === 'eth' ? 'eth' : 'btc') }}
      ariaLabelKey="cockpit.assetGroup"
      resolveText={resolve} />
  )
}

/**
 * 抽屉正文：与页面共用同一份 `DogDetailMain`，只按抽屉自身容器尺寸等比缩放画布；
 * 页面页头不在抽屉里重复（标题/关闭键/资产切换归平台 Drawer 的标题与动作槽）。
 */
function DogDetailDrawerViewport(): ReactElement {
  const { ref, fit, size } = useDogDetailContainerFit()
  const mainHeight = Math.max(0, fit.dh - 64)
  const canvasWidth = fit.dw * fit.scale
  const canvasHeight = mainHeight * fit.scale
  const left = size === undefined ? 0 : Math.max(0, (size.w - canvasWidth) / 2)
  const top = size === undefined ? 0 : Math.max(0, (size.h - canvasHeight) / 2)
  return (
    <div className={`zd-root zd-fit${fit.landscape ? ' zd-land' : ''}`} ref={ref} style={varsOf(fit)} data-dog-detail="drawer">
      <div className="zd-main-canvas" style={{ width: fit.dw, height: mainHeight, left, top, transform: `scale(${fit.scale})` }}>
        <DogDetailMain />
      </div>
    </div>
  )
}

/**
 * 戌狗详情抽屉：平台通用 `Drawer`（modal 档、full 档）。标题、关闭键、遮罩、焦点锁、Esc 与回焦
 * 都归平台组件；`contract-cockpit-drawer` surface 仍指向这个壳，与看板卡头入口共用同一份内容。
 */
export function DogDetailDrawer(props: DogDetailDrawerProps): ReactElement {
  const { resolve } = useDerivativesText()
  return (
    <DogDetailProvider host={props}>
      <Drawer
        open
        mode="modal"
        size="full"
        contentPadding="flush"
        bodyClassName="zd-drawer-body-host"
        titleKey="cockpit.title"
        actions={<DogDetailDrawerActions />}
        resolveText={resolve}
        onClose={props.onClose}>
        <DogDetailDrawerViewport />
      </Drawer>
    </DogDetailProvider>
  )
}
