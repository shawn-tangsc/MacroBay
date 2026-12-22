import type { ReactElement } from 'react'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import { useNewsroomTextResolver } from './newsroomTextRuntime'

export type NewsroomPageEntryProps = Readonly<{
  /** 用例可注入读口；生产不传走真实 IPC 与 agentHall。 */
  client?: NewsroomReadClient
}>

/**
 * 首页十二生肖图 → 隐藏页「巳蛇 · 新闻编辑部」的零 prop 页面入口。
 * 与殿里头像的 `NewsroomSurface` 共用 `NewsroomScreen` / `NewsroomBody`；
 * 整页设计 `.top` + `.main`，无抽屉关闭键，`usePageActive` 随工作区页签暂停。
 */
export function NewsroomPageEntry(props: NewsroomPageEntryProps): ReactElement {
  const resolveText = useNewsroomTextResolver()
  return (
    <NewsroomScreen
      resolveText={resolveText}
      topBarAs="div"
      {...(props.client === undefined ? {} : { client: props.client })}
    />
  )
}
