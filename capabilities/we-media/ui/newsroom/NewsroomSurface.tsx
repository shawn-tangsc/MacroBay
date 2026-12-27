import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { createNewsroomReadClient, type NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomBody } from './NewsroomBody'
import { NewsroomTopBar } from './NewsroomTopBar'
import { newsroomKey } from './newsroomModel'
import { useNewsroomTextResolver } from './newsroomTextRuntime'
import { useNewsroomTime } from './newsroomTime'
import { useNewsroomReads } from './useNewsroomReads'

import './newsroom.css'

export type NewsroomSurfaceProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
  /** 用例可注入读口；生产不传走真实 IPC 与 agentHall。 */
  client?: NewsroomReadClient
}>

/**
 * 殿里巳蛇头像的能力 surface 入口（SurfaceHost 传的只有 `{ onClose, returnFocusTo? }`）。
 * 壳用平台 `SideDrawer`（inline：遮罩 / inert / Esc / 关闭键 / 焦点回位归它）；
 * headerSlot 放进设计 `.top`，正文放 `NewsroomBody`；宽度取所在容器可用宽度，不写死 1440/1080。
 */
export function NewsroomSurface(props: NewsroomSurfaceProps): ReactElement {
  const { onClose, returnFocusTo, client: injected } = props
  const resolveText = useNewsroomTextResolver()
  const formatTime = useShellTimeFormat()
  const time = useNewsroomTime(formatTime)
  const client = useMemo(() => injected ?? createNewsroomReadClient(), [injected])
  const reads = useNewsroomReads(client)
  const candidateDetail = client.candidateDetail
  const candidateClient = useMemo(
    () => candidateDetail === undefined ? undefined : { detail: candidateDetail },
    [candidateDetail]
  )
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
    <div className="we-newsroom we-newsroom--surface" data-newsroom="surface" data-run-state={reads.runtime.state} data-paused={reads.active ? 'false' : 'true'}>
      <div ref={measureRef} className="we-nr-measure" aria-hidden="true" />
      <SideDrawer
        title={resolveText(newsroomKey('brand.title'))}
        widthPx={widthPx}
        headerSlot={(
          <div className="we-nr-top">
            <NewsroomTopBar board={reads.board} runtime={reads.runtime} resolveText={resolveText} paused={!reads.active} />
          </div>
        )}
        onClose={onClose}
        {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      >
        <NewsroomBody
          reads={reads}
          resolveText={resolveText}
          time={time}
          {...(candidateClient === undefined ? {} : { candidateClient })}
        />
      </SideDrawer>
    </div>
  )
}
