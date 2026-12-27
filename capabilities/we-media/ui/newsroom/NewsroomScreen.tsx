import { useMemo, type ReactElement } from 'react'

import { createNewsroomReadClient, type NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomBody } from './NewsroomBody'
import { NewsroomTopBar } from './NewsroomTopBar'
import type { NewsroomResolveText } from './newsroomModel'
import { useNewsroomTime } from './newsroomTime'
import { useNewsroomReads } from './useNewsroomReads'

import './newsroom.css'

export type NewsroomScreenProps = Readonly<{
  resolveText: NewsroomResolveText
  /** 页面宿主可注入读者时区时刻格式化器；不传走平台默认。 */
  formatTime?: (instant: string, precision?: 'minute' | 'second') => string
  /** 用例/嵌入可注入读口；不传走真实 IPC 与 agentHall。 */
  client?: NewsroomReadClient
  /** 隐藏页页面宿主用 div 做 .top，避免工作区页签内嵌套 header。 */
  topBarAs?: 'header' | 'div'
}>

/**
 * 巳蛇 · 新闻编辑部 — 整屏形态：隐藏页主入口 `NewsroomPageEntry` 与殿里头像的
 * `NewsroomSurface` 共用这一份；只换外壳（页签页 / SideDrawer），内容与状态同一份。
 *
 * 结构：`.app` 两行（顶栏 + `.main`）；殿里头像打开的 surface 形态由 `NewsroomSurface`
 * 用同一份 `NewsroomTopBar` + `NewsroomBody` 放进平台 `SideDrawer`。
 */
export function NewsroomScreen(props: NewsroomScreenProps): ReactElement {
  const { resolveText, formatTime, client: injected, topBarAs } = props
  const time = useNewsroomTime(formatTime)
  const client = useMemo(() => injected ?? createNewsroomReadClient(), [injected])
  const reads = useNewsroomReads(client)
  const candidateDetail = client.candidateDetail
  const candidateClient = useMemo(
    () => candidateDetail === undefined ? undefined : { detail: candidateDetail },
    [candidateDetail]
  )
  return (
    <div className="we-newsroom" data-newsroom="page" data-run-state={reads.runtime.state} data-paused={reads.active ? 'false' : 'true'}>
      <div className="app">
        <NewsroomTopBar
          board={reads.board}
          runtime={reads.runtime}
          resolveText={resolveText}
          paused={!reads.active}
          {...(topBarAs === undefined ? {} : { as: topBarAs })}
        />
        <NewsroomBody
          reads={reads}
          resolveText={resolveText}
          time={time}
          {...(client.postGenDetail === undefined ? {} : { postGenDetail: client.postGenDetail })}
          {...(candidateClient === undefined ? {} : { candidateClient })}
        />
      </div>
    </div>
  )
}
