import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'

import { bazaarKey } from './bazaarModel'
import { useBazaarTextResolver } from './bazaarTextRuntime'
import { useBazaarTime } from './bazaarTime'
import { BazaarScreen } from './BazaarScreen'
import { bloggerFeedClient } from '../read/bloggerFeedClient'
import type { BazaarBloggerClient, BazaarLiveBoardClient, BazaarLiveClient } from './useBazaarLiveData'

export type BazaarSurfaceProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
  client?: BazaarLiveClient
  boardClient?: BazaarLiveBoardClient
  bloggerClient?: BazaarBloggerClient
}>

/**
 * 殿里申猴头像的能力 surface 入口（SurfaceHost 只传 `{ onClose, returnFocusTo? }`）。
 * 外壳用平台 `SideDrawer`：平台标题行 + 关闭键留壳自己，设计 `.top` 与整屏正文放进抽屉正文
 * （同一份 `BazaarScreen`）；宽度取所在容器可用宽度，不写死 1440/1280。
 */
export function BazaarSurface(props: BazaarSurfaceProps): ReactElement {
  const { onClose, returnFocusTo, client, boardClient, bloggerClient } = props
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
    <div className="mi-bazaar mi-bazaar--surface" data-task="busy">
      <div ref={measureRef} className="mi-bz-measure" aria-hidden="true" />
      <SideDrawer
        title={resolveText(bazaarKey('brand.title'))}
        widthPx={widthPx}
        onClose={onClose}
        {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      >
        <BazaarScreen
          resolveText={resolveText}
          time={time}
          {...(client === undefined ? {} : { client })}
          {...(boardClient === undefined ? {} : { boardClient })}
          bloggerClient={bloggerClient ?? bloggerFeedClient}
          includeTopBar
          topBarAs="div"
          brandHeading="div"
        />
      </SideDrawer>
    </div>
  )
}
