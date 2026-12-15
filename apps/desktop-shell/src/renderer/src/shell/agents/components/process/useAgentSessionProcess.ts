import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  AgentSessionEventEpochWire,
  AgentSessionEventsUnavailableReason
} from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { listSessionEventEpochsViaApi, listSessionEventsViaApi } from './agentProcessDataApi'
import { buildAgentProcessTimeline, type AgentProcessTimelineItem } from './agentProcessTimeline'

/**
 * 过程流的读取状态。**初值就是「正在读」**，不是「空」：首帧先画空态，
 * 读者会先看到「这个会话还没有过程记录」，再看到它跳成时间线——那是在报一个还没查清的事实。
 *
 * 三种「确实没有」分开，因为它们对读者是三件事：
 * - `before-ledger`：会话比过程记录上线还早，当时没有记（不是丢了）；
 * - `never-recorded`：这台机器开始记了，但这个会话一条都没有；
 * - `segment-empty`：这个会话有记录，只是**这一段**没有事件。
 */
export type AgentProcessLoadState =
  | { status: 'loading' }
  | {
      status: 'ready'
      epochs: AgentSessionEventEpochWire[]
      epoch: string
      /** 这一段之前还有更早的段（运行时重启过）。 */
      hasOlderEpoch: boolean
      items: AgentProcessTimelineItem[]
    }
  | {
      status: 'segment-empty'
      epochs: AgentSessionEventEpochWire[]
      epoch: string
      hasOlderEpoch: boolean
    }
  | { status: 'never-recorded' }
  | { status: 'before-ledger' }
  | { status: 'unavailable'; reason: AgentSessionEventsUnavailableReason }

export function useAgentSessionProcess(input: {
  sessionId: string | null
  /** 会话创建时刻：用来判「早于过程记录上线」。 */
  sessionCreatedAt: string | null
  open: boolean
  platform?: Window['platform']
}): {
  state: AgentProcessLoadState
  selectedEpoch: string | null
  reload: () => void
  selectEpoch: (epoch: string) => void
} {
  const { sessionId, sessionCreatedAt, open } = input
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
    const epochs = epochsResult.epochs
    if (epochs.length === 0) {
      // 有基准、会话更早 → 「早于过程记录上线」；判不出来就说「从没记过」，不猜。
      const ledgerSince = Date.parse(epochsResult.ledgerSince ?? '')
      const created = Date.parse(sessionCreatedAt ?? '')
      setState(
        Number.isFinite(ledgerSince) && Number.isFinite(created) && created < ledgerSince
          ? { status: 'before-ledger' }
          : { status: 'never-recorded' }
      )
      return
    }
    // 清单是「最近一段在前」；默认看最新那段。
    const target = selectedEpoch !== null && epochs.some((item) => item.runtimeEpoch === selectedEpoch)
      ? selectedEpoch
      : epochs[0]!.runtimeEpoch
    // 「以下是新的一段」只在这一段之前**还有更早的段**时才成立：
    // 清单是最近在前，所以看的是「它不是最后一条（最老那条）」。
    const hasOlderEpoch = epochs.findIndex((item) => item.runtimeEpoch === target) < epochs.length - 1

    const events = await listSessionEventsViaApi(platform, sessionId, target)
    if (isStale()) return
    if (!events.ok) {
      setState({ status: 'unavailable', reason: events.reason })
      return
    }
    const items = buildAgentProcessTimeline({ events: events.events, hasOlderEpoch })
    if (items.length === 0) {
      setState({ status: 'segment-empty', epochs, epoch: target, hasOlderEpoch })
      return
    }
    setState({ status: 'ready', epochs, epoch: target, hasOlderEpoch, items })
  }, [input.platform, selectedEpoch, sessionCreatedAt, sessionId])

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

  return { state, selectedEpoch, reload, selectEpoch }
}
