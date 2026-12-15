import { lazy, Suspense, type ComponentProps } from 'react'

import { StateView } from '@platform/ui/components/state'

/**
 * 壳层里「打开才用」的两页：智能体 / 助手。
 *
 * 为什么拆：首屏默认页是产品看板，这两页要等读者点菜单才需要；而它们（连同消息列表、虚拟化、
 * 输入框那整套）此前是静态 import，dev 下必须整棵先加载并 transform——代码越长启动越慢。
 *
 * 为什么用同名包装而不是改调用点：两个宿主（主窗、分离窗）各自的 JSX 一个字都不动，
 * 只把 import 的来源换到这一个文件。加载期显示 `StateView.loading`，与其它等待一致，不留空白。
 */
const AgentPageLazy = lazy(async () => ({ default: (await import('../agents/AgentPage')).AgentPage }))
const AssistantPageLazy = lazy(async () => ({
  default: (await import('../assistants/AssistantPage')).AssistantPage
}))

type AgentPageProps = ComponentProps<typeof AgentPageLazy>
type AssistantPageProps = ComponentProps<typeof AssistantPageLazy>

export function AgentPage(props: AgentPageProps): React.ReactElement {
  return (
    <Suspense fallback={<StateView state="loading" />}>
      <AgentPageLazy {...props} />
    </Suspense>
  )
}

export function AssistantPage(props: AssistantPageProps): React.ReactElement {
  return (
    <Suspense fallback={<StateView state="loading" />}>
      <AssistantPageLazy {...props} />
    </Suspense>
  )
}
