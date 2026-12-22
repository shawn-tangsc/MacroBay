import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView, useStateViewText } from '@platform/ui/components/state'

import { useDerivativesText } from '../../../i18n'

export type DogDetailSlotKind = 'loading' | 'empty' | 'error'

/**
 * 非正常态只替换原内容槽（列表体/图表体/摘要值槽）：外框、面板头与尺寸不变。
 * 加载走平台 LoadingState，空/错走平台 StateView（错误态带重试动作）。
 */
export function DogDetailSlot({ kind, onRetry }: Readonly<{ kind: DogDetailSlotKind; onRetry?: () => void }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const resolveStateText = useStateViewText()
  if (kind === 'loading') return <LoadingState fill label={resolve('dogDetail.loading')} />
  if (kind === 'empty') return <StateView state="empty" reasonCode="nothing-in-window" size="md" resolveText={resolveStateText} />
  return (
    <StateView
      state="error"
      reasonCode="unreadable"
      size="md"
      resolveText={resolveStateText}
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRetry ?? (() => undefined) }} />
  )
}

export function slotKindOf(state: string): DogDetailSlotKind | undefined {
  if (state === 'loading') return 'loading'
  if (state === 'idle') return 'loading'
  if (state === 'empty') return 'empty'
  if (state === 'unavailable' || state === 'not-configured') return 'error'
  return undefined
}
