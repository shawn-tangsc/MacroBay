/**
 * 利率路径的殿表面入口（C7-2）：只收 `{ onClose, returnFocusTo? }`。
 *
 * 殿点头像打开它时，宿主不传数据、不传文案：读口、文案都在本包内自取。
 * 读到读数就渲染 `PolicyPathDrawer`；读不到（或正在读）在同一个抽屉壳里给出错误/等待态，
 * 不静默、不拿空读数冒充「没有」。
 */
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { SideDrawer } from '@platform/ui/components/side-drawer'

import { policyPathText } from '../../i18n/policyPathText'
import { PolicyPathDrawer } from './PolicyPathDrawer'
import { PolicyPathTextProvider } from './PolicyPathTextContext'
import { policyPathReadingClient } from '../read/policyPathReadingClient'
import { usePolicyPathReading } from './usePolicyPathReading'

export type PolicyPathSurfaceProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

const DRAWER_TEXT_KEYS = {
  compareHintInfoLabel: 'pages.intelligence.portal.dashboard.policyPath.compareHintInfoLabel',
  sepStepsInfoLabel: 'pages.intelligence.portal.dashboard.policyPath.sepStepsInfoLabel',
  basisInfoLabel: 'pages.intelligence.portal.dashboard.policyPath.basisInfoLabel'
} as const

type PolicyPathSurfaceText = typeof policyPathText['zh-CN'] | typeof policyPathText['en-US']

function resolverFor(text: PolicyPathSurfaceText): (key: string) => string {
  return (key) => {
    if (key === DRAWER_TEXT_KEYS.compareHintInfoLabel) return text.compareHintInfoLabel
    if (key === DRAWER_TEXT_KEYS.sepStepsInfoLabel) return text.sepStepsInfoLabel
    if (key === DRAWER_TEXT_KEYS.basisInfoLabel) return text.basisInfoLabel
    return ''
  }
}

export function PolicyPathSurface({ onClose, returnFocusTo }: PolicyPathSurfaceProps): React.ReactElement {
  const language = useShellLanguage()
  const text = policyPathText[language]
  const { result, reload } = usePolicyPathReading(policyPathReadingClient, true)

  if (result?.state === 'available') {
    return (
      <PolicyPathTextProvider resolveText={resolverFor(text)}>
        <PolicyPathDrawer
          reading={result.reading}
          text={text}
          onClose={onClose}
          returnFocusTo={returnFocusTo}
          layer="inline"
        />
      </PolicyPathTextProvider>
    )
  }

  return (
    <SideDrawer
      title={text.title}
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      layer="inline"
    >
      {result?.state === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: reload }}
        />
      ) : (
        <StateView state="loading" />
      )}
    </SideDrawer>
  )
}
