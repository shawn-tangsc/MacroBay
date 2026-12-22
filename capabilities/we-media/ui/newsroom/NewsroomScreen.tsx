import type { ReactElement } from 'react'

import { NewsroomBody } from './NewsroomBody'
import { NewsroomTopBar } from './NewsroomTopBar'
import type { NewsroomResolveText, NewsroomStaticSnapshot } from './newsroomModel'
import { useNewsroomTime } from './newsroomTime'

import './newsroom.css'

export type NewsroomScreenProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  resolveText: NewsroomResolveText
  /** 页面宿主可注入读者时区时刻格式化器；不传走平台默认。 */
  formatTime?: (instant: string, precision?: 'minute' | 'second') => string
}>

/**
 * 巳蛇 · 新闻编辑部 — 整屏（页面宿主形态，保留给日后复用）。
 *
 * 结构：`.app` 两行（顶栏 + `.main`）；殿里头像打开的 surface 形态由 `NewsroomSurface`
 * 用同一份 `NewsroomTopBar` + `NewsroomBody` 放进平台 `SideDrawer`。
 */
export function NewsroomScreen(props: NewsroomScreenProps): ReactElement {
  const { snapshot, resolveText, formatTime } = props
  const time = useNewsroomTime(formatTime)
  return (
    <div className="we-newsroom" data-newsroom="page">
      <div className="app">
        <NewsroomTopBar snapshot={snapshot} resolveText={resolveText} time={time} />
        <NewsroomBody snapshot={snapshot} resolveText={resolveText} time={time} />
      </div>
    </div>
  )
}
