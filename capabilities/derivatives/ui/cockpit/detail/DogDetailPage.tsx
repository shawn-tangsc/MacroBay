import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'

import { DogDetailProvider, type DogDetailContentProps } from './DogDetailContext'
import { DogDetailMain } from './DogDetailMain'
import { DogDetailTopBar } from './DogDetailTopBar'
import { DOG_DETAIL_UNMEASURED, dogDetailFit, type DogDetailFit } from './dogDetailModel'

import './dogDetail.css'
import '../../positioning/PositioningPanel.css'
import '../cockpitDrawer.css'
import './dogDetailExtra.css'

function varsOf(fit: DogDetailFit): CSSProperties {
  return {
    '--zd-dw': `${fit.dw}px`,
    '--zd-dh': `${fit.dh}px`,
    '--zd-s': String(fit.scale)
  } as CSSProperties
}

/** 以**内容容器**尺寸算两档画布（不读 window）；ResizeObserver 跟随容器变化。 */
export function useDogDetailContainerFit(): Readonly<{
  ref: React.RefObject<HTMLDivElement | null>
  fit: DogDetailFit
  size: Readonly<{ w: number; h: number }> | undefined
}> {
  const ref = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<Readonly<{ w: number; h: number }> | undefined>(undefined)
  useLayoutEffect(() => {
    const node = ref.current
    if (node === null) return undefined
    const measure = (): void => { setSize({ w: node.clientWidth, h: node.clientHeight }) }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const fit = size === undefined ? DOG_DETAIL_UNMEASURED : dogDetailFit(size.w, size.h)
  return { ref, fit, size }
}

/**
 * 戌狗 · 合约驾驶舱详情页（路由级新页面的全屏壳）：内容只此一份，
 * 与抽屉共享 `DogDetailProvider`、顶栏与主体；外壳只负责容器与缩放。
 */
export const DogDetailPage: React.FC<DogDetailContentProps> = (props) => {
  const { ref, fit } = useDogDetailContainerFit()
  return (
    <DogDetailProvider host={props}>
      <div className={`zd-root zd-fit${fit.landscape ? ' zd-land' : ''}`} ref={ref} style={varsOf(fit)} data-dog-detail="page">
        <div className="zd-app" style={{ left: fit.left, top: fit.top }}>
          <DogDetailTopBar />
          <DogDetailMain />
        </div>
      </div>
    </DogDetailProvider>
  )
}

export const DogDetailContent: React.FC<DogDetailContentProps> = DogDetailPage
