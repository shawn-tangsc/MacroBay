import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'

import { useDerivativesText } from '../../../i18n'
import { DogDetailProvider, type DogDetailContentProps } from './DogDetailContext'
import { DogDetailMain } from './DogDetailMain'
import { DogDetailTopBar } from './DogDetailTopBar'
import { DOG_DETAIL_UNMEASURED, dogDetailFit } from './dogDetailModel'

import './dogDetail.css'
import './dogDetailExtra.css'

export type DogDetailDrawerProps = DogDetailContentProps & Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

function varsOf(widthPx: number, fit: Readonly<{ dw: number; dh: number; scale: number }>): CSSProperties {
  return {
    '--zd-dw': `${fit.dw}px`,
    '--zd-dh': `${fit.dh}px`,
    '--zd-s': String(fit.scale),
    width: widthPx
  } as CSSProperties
}

/**
 * 戌狗详情抽屉（殿头像入口 / 看板卡头入口同一份）：复用平台 `SideDrawer`。
 * 设计顶栏进 headerSlot，主体进正文；关闭键与 Esc 归 SideDrawer。内容按可用容器等比缩放，
 * 抽屉宽取可用宽度（上限 1728，两侧各留 16 边距），桌面窗口走 1728×1080 横屏画布。
 */
export function DogDetailDrawer(props: DogDetailDrawerProps): ReactElement {
  const { resolve } = useDerivativesText()
  const { onClose, returnFocusTo, ...host } = props
  const measureRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<Readonly<{ w: number; h: number }> | undefined>(undefined)
  useLayoutEffect(() => {
    const node = measureRef.current
    if (node === null) return undefined
    const measure = (): void => { setSize({ w: node.clientWidth, h: node.clientHeight }) }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const widthPx = size === undefined ? 1200 : Math.min(1728, Math.max(320, size.w - 32))
  const fit = size === undefined ? DOG_DETAIL_UNMEASURED : dogDetailFit(widthPx, size.h)
  return (
    <>
      <div ref={measureRef} className="zd-drawer-measure" aria-hidden="true" />
      <DogDetailProvider host={host}>
        <div className="zd-drawer-scope" style={{ '--zd-drawer-top': `${fit.top}px` } as CSSProperties}>
          <SideDrawer
            title={resolve('cockpit.title')}
            widthPx={widthPx}
            headerSlot={(
              <div className={`zd-root zd-fit zd-drawer-head${fit.landscape ? ' zd-land' : ''}`} style={{ ...varsOf(widthPx, fit), height: 64 * fit.scale }}>
                <div className="zd-drawer-scale" style={{ width: fit.dw, height: 64, left: fit.left, top: 0, transform: `scale(${fit.scale})` }}>
                  <DogDetailTopBar drawer />
                </div>
              </div>
            )}
            onClose={onClose}
            {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
          >
            <div className={`zd-root zd-fit zd-drawer-body${fit.landscape ? ' zd-land' : ''}`}
              style={{ ...varsOf(widthPx, fit), height: '100%' }}>
              <div className="zd-drawer-scale" style={{ width: fit.dw, height: fit.dh - 64, left: fit.left, top: 0, transform: `scale(${fit.scale})` }}>
                <DogDetailMain landscape={fit.landscape} />
              </div>
            </div>
          </SideDrawer>
        </div>
      </DogDetailProvider>
    </>
  )
}
