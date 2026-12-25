import type { ReactElement } from 'react'

import { useBazaarTextResolver } from './bazaarTextRuntime'
import { useBazaarTime } from './bazaarTime'
import { BazaarPage } from './BazaarScreen'
import { bloggerFeedClient } from '../read/bloggerFeedClient'
import { sourceHealthClient as defaultSourceHealthClient } from '../read/sourceHealthClient'
import type { BazaarBloggerClient, BazaarLiveBoardClient, BazaarLiveClient, BazaarSquadClient } from './useBazaarLiveData'
import type { BazaarSourceHealthClient } from './bazaarSourceHealth'

/**
 * 生肖殿 → 隐藏页「申猴 · 情报黑市」的零 prop 页面入口。
 * 与殿里抽屉共用同一份 `BazaarScreen` / 真实读口 / 自持文案 / 时间层；默认按原稿 v1 播放忙碌动效。
 */
export function BazaarPageEntry(props: Readonly<{
  client?: BazaarLiveClient
  boardClient?: BazaarLiveBoardClient
  bloggerClient?: BazaarBloggerClient
  squadClient?: BazaarSquadClient
  sourceHealthClient?: BazaarSourceHealthClient
  /** 页面形态的设置入口回调：由产品页传入并挂设置中心宿主；不传则顶栏没有齿轮。 */
  onOpenSettings?: () => void
}>): ReactElement {
  const resolveText = useBazaarTextResolver()
  const time = useBazaarTime()
  return (
    <BazaarPage
      resolveText={resolveText}
      time={time}
      {...(props.client === undefined ? {} : { client: props.client })}
      {...(props.boardClient === undefined ? {} : { boardClient: props.boardClient })}
      {...(props.squadClient === undefined ? {} : { squadClient: props.squadClient })}
      bloggerClient={props.bloggerClient ?? bloggerFeedClient}
      sourceHealthClient={props.sourceHealthClient ?? defaultSourceHealthClient}
      {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
      topBarAs="div"
    />
  )
}
