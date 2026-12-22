import type { ReactElement } from 'react'

import { useBazaarTextResolver } from './bazaarTextRuntime'
import { useBazaarTime } from './bazaarTime'
import { BazaarPage } from './BazaarScreen'
import type { BazaarLiveBoardClient, BazaarLiveClient } from './useBazaarLiveData'

/**
 * 生肖殿 → 隐藏页「申猴 · 情报黑市」的零 prop 页面入口。
 * 与殿里抽屉共用同一份 `BazaarScreen` / 静态快照 / 自持文案 / 时间层；默认按原稿 v1 播放忙碌动效。
 */
export function BazaarPageEntry(props: Readonly<{
  client?: BazaarLiveClient
  boardClient?: BazaarLiveBoardClient
}>): ReactElement {
  const resolveText = useBazaarTextResolver()
  const time = useBazaarTime()
  return (
    <BazaarPage
      resolveText={resolveText}
      time={time}
      {...(props.client === undefined ? {} : { client: props.client })}
      {...(props.boardClient === undefined ? {} : { boardClient: props.boardClient })}
      topBarAs="div"
    />
  )
}
