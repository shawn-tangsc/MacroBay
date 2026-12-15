import { useEffect, useRef, useState } from 'react'

import { QueryDeadlineError, withQueryDeadline } from '../../../shared/ipc/queryDeadline'

import type { IntelligenceCapitalConditionsClient } from '../../../shared/ipc/intelligenceCapitalConditionsClient'
import type { ModuleSignal } from '../../../../contracts/moduleSignal'
import { isCanonicalCapitalConditionsSnapshotTime } from '../../../../contracts/intelligenceQueryContracts'
import { moduleSignalClient } from '../../../shared/ipc/moduleSignalClient'
import type { ModuleSignalAnalysisRead } from '../../../../service/intelligence/analysis/signalAnalysisRead'

import { etfChipAnalysisOf, projectDashboardCapitalConditionsSnapshot, projectEtfFlowAnomalyChip, type DashboardCapitalConditionsState } from './capitalConditionsModel'

type SignalClient = { query: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead> }

type Input = {
  client?: Pick<IntelligenceCapitalConditionsClient, 'querySnapshot'>
  /** Defaults to the real bridge; a test hands in its own reader. */
  signalClient?: SignalClient
  now: () => Date
  /** Bumped by the panel's 刷新 after it has asked for the sources to be collected again. */
  reloadKey?: number
  /** Bumped by the panel's 重试, which re-reads without asking the sources for a new copy. */
  retryKey?: number
  /** 读者把资本这两格关掉了：不读、停在等待态；卡片由上层整张跳过。 */
  disabled?: boolean
  /** 「采集写了库」的计数：变了就重读一次（读失败沿用上一次并标 `stale`，这条已有）。 */
  revision?: number
}

/**
 * How long the first read keeps trying before it admits failure.
 *
 * A read that fails instantly is usually a source still starting up, not a broken one, and the
 * reader should not see "failed" and then data a moment later — that flash reads as "your numbers
 * are gone". Two backoffs give it about 1.6 seconds to come back; after that the failure is real
 * enough to show, and the panel offers a retry.
 */
export const capitalConditionsReadRetryDelaysMs = [400, 1200] as const

/** 卡片在等的那一态：全仓只此一个对象；重试那一帧借它返回，不每帧造新对象。 */
const LOADING_STATE: DashboardCapitalConditionsState = Object.freeze({ state: 'loading' })

export function useCapitalConditions({ client, signalClient, now, reloadKey = 0, retryKey = 0, disabled = false, revision = 0 }: Input): DashboardCapitalConditionsState {
  const [state, setState] = useState<DashboardCapitalConditionsState>(LOADING_STATE)
  const [mountInput] = useState(() => ({ client, signalClient, now }))
  // 一次读的「输入」：重试、刷新、采集修订、开关。它一变就是新一次读。
  const readKey = `${String(reloadKey)}:${String(retryKey)}:${String(revision)}:${disabled ? '1' : '0'}`
  const [appliedReadKey, setAppliedReadKey] = useState(readKey)
  // 新一次读已经开始、但 effect 还没跑：屏上如果还是终态，这一次渲染就按 loading 返回。
  // 只靠 effect 里 reset 会先提交一帧错误态（effect 在 paint 之后才跑），读者会看到
  // 「暂时读不到」闪一下——正是 2026-12-14「如果是还在读，那应该 loading 啊」要消掉的东西。
  const restarting = readKey !== appliedReadKey && (state.state === 'unavailable' || state.state === 'empty')
  // The attempt loop outlives a single render, so it reads the newest state from a ref instead of
  // from the closure it was created in.
  const latest = useRef(state)
  const apply = (next: DashboardCapitalConditionsState): void => {
    latest.current = next
    setState(next)
  }

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    setAppliedReadKey(readKey)
    if (disabled) { apply({ state: 'loading' }); return () => { active = false } }
    const asOf = readCanonicalClock(mountInput.now)
    const queryClient = mountInput.client
    if (!asOf || !queryClient) {
      // 两种都不是「读了但没读成」：时钟不合法是调用方给错了 asOf，客户端没接上是装配缺了东西。
      // 它们与读失败分开，读者才不会对着一个永远不会好的重试一直点。
      apply({ state: 'unavailable', reason: asOf ? 'client-unavailable' : 'invalid-clock' })
      return () => { active = false }
    }

    // The chip comes from the module's rule, not from the series: the two reads answer different
    // questions and either may fail alone. `undefined` means the signal read itself failed — a
    // different fact from a rule with nothing to say (`[]`), and the chip must not merge them.
    const signals = readSignals(mountInput.signalClient ?? moduleSignalClient, asOf)

    // 新一次读已经开始：屏上如果还是终态（没读到 / 没有数据），先回 loading。
    // 否则点「再试一次」后错误态会一直挂到结果回来，读者看不出请求已经重新发出
    // （用户 2026-12-14「如果是还在读，那应该 loading 啊」）。有数据时的重读不走这一支：
    // 读数留在屏上，失败才标「这是上一次的读数」。
    if (latest.current.state === 'unavailable' || latest.current.state === 'empty') apply({ state: 'loading' })

    const read = (attempt: number): void => {
      // 一次读挂起不 settle 时不许一直转：10 秒后按「这次失败」走下面的分支（原因记 timeout）。
      void withQueryDeadline(queryClient.querySnapshot({ asOf })).then((result) => {
        const projected = projectDashboardCapitalConditionsSnapshot(result, asOf)
        if (!active) return
        // 本地行先落屏（用户 2026-12-14）：信号那一路只补「市场资金流」的规则牌，
        // 不许把两张表挡在 loading 后面——读口排队时，整卡转圈会把本地已有的行一起遮掉。
        if (projected.state !== 'available') { apply(projected); return }
        apply(projected)
        void signals.then((signalRead) => {
          if (!active) return
          // 只有这次快照还在屏上才贴牌：中途被更晚的一次读替换掉，就不许把旧牌贴到新数上。
          if (latest.current !== projected) return
          const chip = projectEtfFlowAnomalyChip(signalRead)
          const analysis = etfChipAnalysisOf(signalRead)
          apply({ ...projected, etfSignal: chip, ...(analysis ? { etfSignalAnalysis: analysis } : {}) })
        })
      }).catch((error: unknown) => {
        if (!active) return
        // Readings already on screen outrank a failed refresh: keep them and say they are old.
        if (latest.current.state === 'available') {
          apply({ ...latest.current, stale: true })
          return
        }
        // **超时不再重排**：这一跳已经等了整整 10 秒，再排三次就是 30 秒的空转。
        // 它落在与失败同一个终态档（可见文案同一句、动作同一颗），只有原因码不同（诊断用）。
        if (error instanceof QueryDeadlineError) {
          apply({ state: 'unavailable', reason: 'timeout' })
          return
        }
        const delay = capitalConditionsReadRetryDelaysMs[attempt]
        if (delay === undefined) {
          apply({ state: 'unavailable', reason: 'query-failed' })
          return
        }
        timer = setTimeout(() => { if (active) read(attempt + 1) }, delay)
      })
    }

    read(0)
    return () => { active = false; if (timer) clearTimeout(timer) }
  }, [mountInput, reloadKey, retryKey, disabled, revision])

  return restarting ? LOADING_STATE : state
}

async function readSignals(client: SignalClient, asOf: string): Promise<ModuleSignalAnalysisRead> {
  try {
    // The window belongs to the chip too, but this hook only needs the signal to pick its state.
    return await client.query({ asOf })
  } catch {
    // One shape for "could not read", whether the client threw or answered in another shape.
    return { state: 'unavailable', failureCode: 'query-failed' }
  }
}

function readCanonicalClock(now: () => unknown): string | undefined {
  try {
    const instant = now()
    if (!(instant instanceof Date) || !Number.isFinite(instant.getTime())) return undefined
    const asOf = instant.toISOString()
    return isCanonicalCapitalConditionsSnapshotTime(asOf) ? asOf : undefined
  } catch {
    return undefined
  }
}
