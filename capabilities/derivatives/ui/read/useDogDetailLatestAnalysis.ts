import { useEffect, useState } from 'react'

import { readDogDetailLatestAnalysis, type DogDetailLatestAnalysisRead } from './dogDetailLatestAnalysisRead'

export type DogDetailLatestAnalysisView = DogDetailLatestAnalysisRead | Readonly<{ state: 'loading' }>

/**
 * 「最近分析结论」卡的数据 hook：挂载读一次，读失败后由重试动作再读；不轮询、不编样例。
 * 读口走 `readDogDetailLatestAnalysis`（agentHall.list + detail）。
 */
export function useDogDetailLatestAnalysis(): Readonly<{
  view: DogDetailLatestAnalysisView
  retry: () => void
}> {
  const [view, setView] = useState<DogDetailLatestAnalysisView>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    void readDogDetailLatestAnalysis().then((result) => {
      if (!cancelled) setView(result)
    }).catch(() => {
      if (!cancelled) setView({ state: 'error' })
    })
    return () => { cancelled = true }
  }, [attempt])

  const retry = (): void => {
    setView({ state: 'loading' })
    setAttempt((value) => value + 1)
  }
  return { view, retry }
}
