import { useCallback, useRef, useState, type ReactElement } from 'react'

import { BazaarPageEntry } from '@capabilities/intelligence/ui'
import {
  openSettingsHub as openSettingsHubRequest,
  type SettingsHubEntryId,
  type SettingsHubOpenRequest
} from '@capabilities/settings-hub/ui'
import { ErrorBoundary } from '@platform/ui/components/error-boundary'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import { SettingsHubHost, SettingsHubMount } from '../../shared/settings/SettingsHubMount'

type BazaarSettingsHubRequest = Readonly<{
  key: number
  entry: SettingsHubEntryId
  focusTarget?: string
}>

/** 申猴 · 情报黑市页面（路由级）：内容与殿里抽屉同一份；页面形态自带右上角设置入口与设置中心宿主。 */
export default function IntelligenceBazaarPage(): ReactElement {
  const pageActive = usePageActive()
  const [settingsHubRequest, setSettingsHubRequest] = useState<BazaarSettingsHubRequest | undefined>(undefined)
  const [settingsHubOpen, setSettingsHubOpen] = useState(false)
  const requestKeyRef = useRef(0)
  const handleSettingsHubRequest = useCallback((request: SettingsHubOpenRequest): void => {
    requestKeyRef.current += 1
    setSettingsHubRequest({
      key: requestKeyRef.current,
      entry: request.entry,
      ...(request.focusTarget === undefined ? {} : { focusTarget: request.focusTarget })
    })
    setSettingsHubOpen(true)
  }, [])
  const closeSettingsHub = useCallback(() => { setSettingsHubOpen(false) }, [])
  const openPageSettings = useCallback(() => {
    openSettingsHubRequest({ entry: 'module:intelligence' })
  }, [])
  return (
    <ErrorBoundary scope="intelligence-bazaar-page">
      <BazaarPageEntry onOpenSettings={openPageSettings} />
      {/* 每页一个宿主，且只在本页活动时注册：切页签不卸载页面，单槽宿主不能被隐藏页占着。 */}
      <SettingsHubHost onRequest={handleSettingsHubRequest} active={pageActive} />
      <SettingsHubMount
        open={settingsHubOpen === true}
        requestKey={settingsHubRequest?.key ?? 0}
        {...(settingsHubRequest === undefined ? {} : { initialEntry: settingsHubRequest.entry })}
        {...(settingsHubRequest?.focusTarget === undefined ? {} : { initialFocusTarget: settingsHubRequest.focusTarget })}
        onClose={closeSettingsHub}
      />
    </ErrorBoundary>
  )
}
