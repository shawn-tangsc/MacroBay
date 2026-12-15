import { Drawer } from '@platform/ui/components/drawer'

import { useAgentText } from '../../agentTextProvider'
import { resolveAgentTextKey } from '../../agentTooltipText'
import AgentProcessPanel from './AgentProcessPanel'

type AgentProcessDrawerProps = {
  open: boolean
  sessionId: string
  /** 会话创建时刻：判「早于过程记录上线」用。**必须从会话实体传下来**，否则这一态在真机上不可达。 */
  sessionCreatedAt: string | null
  onClose: () => void
}

/** 「过程」抽屉：会话页里看这一轮到底做了什么。正文归 `AgentProcessPanel`，这里只管开合与头部。 */
export default function AgentProcessDrawer({
  open,
  sessionId,
  sessionCreatedAt,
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
      bodyClassName="agent-process-host"
      titleKey="processFlow.title"
      resolveText={resolveText}>
      {open ? <AgentProcessPanel sessionId={sessionId} sessionCreatedAt={sessionCreatedAt} /> : null}
    </Drawer>
  )
}
