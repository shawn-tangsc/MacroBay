import { useState } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import { STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state/stateViewText'

import { useAgentText } from '../../agentTextProvider'
import { resolveAgentTextKey } from '../../agentTooltipText'
import AgentProcessDetail from './AgentProcessDetail'
import AgentProcessIndex from './AgentProcessIndex'
import { useAgentSessionProcess } from './useAgentSessionProcess'
import type { AgentProcessRow } from './agentProcessViewModel'

import './agentProcess.css'

/**
 * 「过程」正文：左索引 + 右详情。
 *
 * 数据只走三条只读通道，渲染层没有写事件的路，也没有跨会话读的路。
 * 三种「空」与「读不到」分开画：会话从没记过 / 这一段确实没有 / 读不到（具名原因 + 重试）。
 * 首帧只画「正在读」——先画空态再翻成时间线，等于先报一个还没查清的事实。
 */
export default function AgentProcessPanel({ sessionId }: { sessionId: string }): React.ReactElement {
  const t = useAgentText()
  const resolveText = (key: string): string => resolveAgentTextKey(t, key)
  const { state, reload } = useAgentSessionProcess({ sessionId, open: true })
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)

  const rows: readonly AgentProcessRow[] = state.status === 'ready' ? state.rows : []
  const selected = rows.find((row) => row.seq === selectedSeq) ?? null

  if (state.status === 'loading') {
    return <LoadingState label={resolveText('processFlow.loading')} />
  }
  if (state.status === 'never-recorded') {
    // 这个会话一条过程都没记过：**没有可给的下一步**（没有「创建一条记录」这种动作），
    // 所以用 `not-yet`（动作档 = forbidden）。`never-created` 是 required + `create`，
    // 那是「你去建一条」，在这一屏是假的。
    return <StateView state="empty" reasonCode="not-yet" size="sm" />
  }
  if (state.status === 'segment-empty') {
    // 这一段确实没有事件：与上面的「从没记过」是两句不同的话，句子里带「这段时间」。
    return <StateView state="empty" reasonCode="nothing-in-window" size="sm" />
  }
  if (state.status === 'unavailable') {
    return (
      <StateView
        state="error"
        reasonCode="unreadable"
        size="sm"
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: reload }}
      />
    )
  }
  return (
    <div className="agent-process">
      <AgentProcessIndex
        rows={rows}
        selectedSeq={selectedSeq}
        onSelect={setSelectedSeq}
        resolveText={resolveText}
        label={resolveText('processFlow.title')}
        countLabel={String(rows.length)}
      />
      <AgentProcessDetail
        row={selected}
        resolveText={resolveText}
        labels={{
          what: resolveText('processFlow.detail.what'),
          got: resolveText('processFlow.detail.got'),
          state: resolveText('processFlow.detail.state'),
          prompt: resolveText('processFlow.detailPrompt')
        }}
      />
    </div>
  )
}
