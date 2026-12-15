import { useEffect, useState } from 'react'

import type { AnalysisRequestState } from './marketAnalysisRequestState'

/**
 * 请求那一档的状态，外加一条「已发布」的自动退场。
 *
 * 为什么单独一份：`useMarketAnalysisTimeline.ts` 已经 498 行、顶在 500 门禁上，
 * 直接往里塞一个计时 effect 就红了。抽出来之后调用处是**替换一行、不是新增一行**。
 *
 * 为什么 `published` 要自己退场：它是成功态，但不是**持久**状态。永久挂着会让读者以为
 * 列表顶上那行字永远在说「刚刚发布」，而 60 秒后的实时轮询本来也会把状态洗回 `idle`。
 * 退场用函数式更新：期间若别处已经改了状态（比如读者又点了一次），这里不许把它盖掉。
 */
export function useAnalysisRequestState(publishedNoteMs: number): readonly [
  AnalysisRequestState,
  (next: AnalysisRequestState) => void
] {
  const [requestState, setRequestState] = useState<AnalysisRequestState>('idle')
  useEffect(() => {
    if (requestState !== 'published') return undefined
    const timer = setTimeout(
      () => setRequestState((current) => (current === 'published' ? 'idle' : current)),
      publishedNoteMs
    )
    return () => clearTimeout(timer)
  }, [requestState, publishedNoteMs])
  return [requestState, setRequestState] as const
}
