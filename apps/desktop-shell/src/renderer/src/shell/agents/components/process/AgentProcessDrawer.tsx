import { Drawer } from '@platform/ui/components/drawer'

import { useAgentText } from '../../agentTextProvider'
import { resolveAgentTextKey } from '../../agentTooltipText'
import AgentProcessPanel from './AgentProcessPanel'

type AgentProcessDrawerProps = {
  open: boolean
  sessionId: string
  onClose: () => void
}

/** 「过程」抽屉：会话页里看这一轮到底做了什么。正文归 `AgentProcessPanel`，这里只管开合与头部。 */
export default function AgentProcessDrawer({
  open,
  sessionId,
  onClose
}: AgentProcessDrawerProps): React.ReactElement {
  const t = useAgentText()
  const resolveText = (key: string): string => resolveAgentTextKey(t, key)
  return (
    <Drawer
      open={open}
      onClose={onClose}
      mode="modal"
      size="wide"
      titleKey="processFlow.title"
      resolveText={resolveText}>
      {open ? <AgentProcessPanel sessionId={sessionId} /> : null}
    </Drawer>
  )
}
