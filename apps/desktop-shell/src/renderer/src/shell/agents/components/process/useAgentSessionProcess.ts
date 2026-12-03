import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  AgentSessionEventEpochWire,
  AgentSessionEventsUnavailableReason
} from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { listSessionEventEpochsViaApi, listSessionEventsViaApi } from './agentProcessDataApi'
import { buildAgentProcessRows, type AgentProcessRow } from './agentProcessViewModel'

/**
 * 过程流的读取状态。**初值就是「正在读」**，不是「空」：首帧先画空态，
 * 读者会先看到「这个会话还没有过程记录」，再看到它跳成时间线——那是在报一个还没查清的事实。
 */
export type AgentProcessLoadState =
  /** 还在读：只画占位，不画空、不画错。 */
  | { status: 'loading' }
  | { status: 'ready'; epochs: AgentSessionEventEpochWire[]; epoch: string; rows: AgentProcessRow[] }
  /** 确实没有：这个会话一段 epoch 都没有（从没记过）。 */
  | { status: 'never-recorded' }
  /** 确实没有：有 epoch，但这一段一条事件都没有。 */
  | { status: 'segment-empty'; epochs: AgentSessionEventEpochWire[]; epoch: string }
  /** 读不到：原因原样来自主进程，不折成空。 */
  | { status: 'unavailable'; reason: AgentSessionEventsUnavailableReason }

export type AgentProcessSelection = {
  /** 选中的那一段；null = 跟着最新一段走。 */
  epoch: string | null
  onSelectEpoch: (epoch: string) => void
}

export function useAgentSessionProcess(input: {
  sessionId: string | null
  open: boolean
  platform?: Window['platform']
}): { state: AgentProcessLoadState; reload: () => void; selectEpoch: (epoch: string) => void } {
  const { sessionId, open } = input
  const [state, setState] = useState<AgentProcessLoadState>({ status: 'loading' })
  const [selectedEpoch, setSelectedEpoch] = useState<string | null>(null)
  const requestId = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const platform = input.platform ?? window.platform
    const currentRequest = ++requestId.current
    const isStale = (): boolean => requestId.current !== currentRequest
    if (sessionId === null || sessionId === '') {
      setState({ status: 'never-recorded' })
      return
    }
    setState({ status: 'loading' })

    const epochsResult = await listSessionEventEpochsViaApi(platform, sessionId)
    if (isStale()) return
    if (!epochsResult.ok) {
      setState({ status: 'unavailable', reason: epochsResult.reason })
      return
    }
    // epoch 清单是「最近一段在前」（主进程按最后写入时刻倒排）。
    const epochs = epochsResult.epochs
    if (epochs.length === 0) {
      setState({ status: 'never-recorded' })
      return
    }
    const target = selectedEpoch !== null && epochs.some((item) => item.runtimeEpoch === selectedEpoch)
      ? selectedEpoch
      : epochs[0]!.runtimeEpoch

    const events = await listSessionEventsViaApi(platform, sessionId, target)
    if (isStale()) return
    if (!events.ok) {
      setState({ status: 'unavailable', reason: events.reason })
      return
    }
    const rows = buildAgentProcessRows(events.events)
    if (rows.length === 0) {
      setState({ status: 'segment-empty', epochs, epoch: target })
      return
    }
    setState({ status: 'ready', epochs, epoch: target, rows })
  }, [input.platform, selectedEpoch, sessionId])

  useEffect(() => {
    if (!open) return
    void load()
  }, [open, load])

  const reload = useCallback((): void => {
    void load()
  }, [load])

  const selectEpoch = useCallback((epoch: string): void => {
    setSelectedEpoch(epoch)
  }, [])

  return { state, reload, selectEpoch }
}
