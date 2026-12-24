import { useEffect, useState } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

/**
 * 这一页在本进程里**是否已经被读者看到过**。
 *
 * 为什么需要它（2026-12-25 主进程事件循环排查）：工作区的页签全部常驻挂载，一个读者打开的
 * 页签（情报、辰龙、戌狗……）在整页重新加载后**全部**重新挂载并各发一轮首轮读，主进程在
 * 12–18 秒里被这些读挤满（`main.event-loop-lag` 最大的几条都紧跟在一屏 `first-frame` 后面，
 * 那 12 秒里主进程只来得及回 4 组 ust-rates 读）。读者此刻只看得到**活动页签**那一页；
 * 从没被看到过的页签不需要提前读任何数据。
 *
 * 语义与 `usePageActive` 不同：`usePageActive` 回答「现在是不是活动页签」，切走就 false；
 * 这里只关心「有没有激活过」——**第一次激活前 false，激活后永远 true**（切走仍保留已挂载的
 * 那页与草稿，跟原来一致）。只在页面顶层用，子组件按它决定是否挂载。
 */
export function useActivatedOnce(): boolean {
  const pageActive = usePageActive()
  const [activated, setActivated] = useState(pageActive)
  useEffect(() => {
    if (pageActive) setActivated(true)
  }, [pageActive])
  return activated
}
