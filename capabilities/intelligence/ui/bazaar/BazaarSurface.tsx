import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'

import { bazaarKey } from './bazaarModel'
import { bazaarStaticSnapshot } from './bazaarStaticData'
import { useBazaarTextResolver } from './bazaarTextRuntime'
import { useBazaarTime } from './bazaarTime'
import { BazaarScreen } from './BazaarScreen'
import { BazaarTopBar } from './BazaarTopBar'

export type BazaarSurfaceProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

/**
 * 殿里申猴头像的能力 surface 入口（SurfaceHost 只传 `{ onClose, returnFocusTo? }`）。
 * 外壳用平台 `SideDrawer`（遮罩 / inert / Esc / 关闭键 / 焦点回位归它）；顶栏放进 headerSlot，
 * 正文是同一份 `BazaarScreen`；宽度取所在容器可用宽度，不写死 1440/1280。
 */
export function BazaarSurface(props: BazaarSurfaceProps): ReactElement {
  const { onClose, returnFocusTo } = props
  const resolveText = useBazaarTextResolver()
  const time = useBazaarTime()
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
    return () => { observer.disconnect() }
  }, [])

  const widthPx = size === undefined ? 1200 : Math.max(320, size.w)

  return (
    <div className="mi-bazaar mi-bazaar--surface" data-task="idle">
      <div ref={measureRef} className="mi-bz-measure" aria-hidden="true" />
      <SideDrawer
        title={resolveText(bazaarKey('brand.title'))}
        widthPx={widthPx}
        headerSlot={(
          <div className="mi-bz-top">
            <BazaarTopBar busy={false} resolveText={resolveText} time={time} />
          </div>
        )}
        onClose={onClose}
        {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      >
        <BazaarScreen snapshot={bazaarStaticSnapshot} resolveText={resolveText} time={time} busy={false} />
      </SideDrawer>
    </div>
  )
}
