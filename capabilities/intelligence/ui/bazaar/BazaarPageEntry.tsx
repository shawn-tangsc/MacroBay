import type { ReactElement } from 'react'

import { bazaarStaticSnapshot } from './bazaarStaticData'
import { useBazaarTextResolver } from './bazaarTextRuntime'
import { useBazaarTime } from './bazaarTime'
import { BazaarPage } from './BazaarScreen'

/**
 * 生肖殿 → 隐藏页「申猴 · 情报黑市」的零 prop 页面入口。
 * 与殿里抽屉共用同一份 `BazaarScreen` / 静态快照 / 自持文案 / 时间层；静态阶段 busy=false。
 */
export function BazaarPageEntry(): ReactElement {
  const resolveText = useBazaarTextResolver()
  const time = useBazaarTime()
  return <BazaarPage snapshot={bazaarStaticSnapshot} resolveText={resolveText} time={time} busy={false} topBarAs="div" />
}
