import { useMemo, useState } from 'react'

import { CockpitCard } from './CockpitCard'
import { staticCockpitRender } from './cockpitStaticRender'
import type { CockpitCardText } from './cockpitText'

import './cockpitCard.css'

/**
 * 卡面挂载点（2026-12-08）：**第一阶段＝纯静态**。
 *
 * 用户 2026-12-08 定了两阶段：先把样式 1:1 还原（这一步一个请求都不发，读数与指针角就是定稿里的值），
 * 样式逐像素比对通过之后才接数据。所以这里只做一件事：把定稿那两套冻结值交给卡面。
 *
 * 第二阶段在这里换成四路真实读数（持仓 7 日序列 / 多空比 / 清算地图 / 费率历史），
 * 全部复用既有通道，不新增契约。
 */
export type CockpitCardSlotProps = Readonly<{
  text: CockpitCardText
  /** 第二阶段用（「采集写了库」的计数）：静态阶段不读数据。 */
  revision?: number
  now?: () => Date
}>

export function CockpitCardSlot(props: CockpitCardSlotProps): React.JSX.Element {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  // 引用要稳：父级每轮重渲染都新建一个 render 对象，会让卡里的写 DOM 逻辑反复触发。
  const render = useMemo(() => staticCockpitRender(asset, props.text), [asset, props.text])
  return (
    <div className="mi-cockpit-card-slot">
      <CockpitCard
        render={render}
        text={props.text}
        asset={asset}
        onAssetChange={setAsset}
      />
    </div>
  )
}
