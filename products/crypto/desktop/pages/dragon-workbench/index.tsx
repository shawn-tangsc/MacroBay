import { useCallback, useRef, useState, type ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { openSettingsHub as openSettingsHubRequest, type SettingsHubOpenRequest } from '@capabilities/settings-hub/ui'

import { DragonWorkbenchPageEntry } from '@capabilities/event-trade/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { SettingsHubHost, SettingsHubMount } from '../../shared/settings/SettingsHubMount'
import '../intelligence/cryptoDashboard.css'

type DragonWorkbenchSettingsRequest = Readonly<{
  key: number
  entry: SettingsHubOpenRequest['entry']
  focusTarget?: string
}>

/** 辰龙 · 事件工作台（隐藏页，路由级）：首页生肖殿辰龙节点打开；不占左侧主菜单。 */
export default function DragonWorkbenchPage(): ReactElement {
  const resolveText = useProductTextKey()
  const pageActive = usePageActive()
  const [settingsHubRequest, setSettingsHubRequest] = useState<DragonWorkbenchSettingsRequest | undefined>(undefined)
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
    openSettingsHubRequest({ entry: 'module:macro-research' })
  }, [])
  return (
    <ErrorBoundary scope="dragon-workbench-page">
      {/* 预览用：纸面建议为空时展示演示卡，确认版式后撤掉这个开关（用户 2026-12-25） */}
      <DragonWorkbenchPageEntry resolveText={resolveText} onOpenSettings={openPageSettings} paperSuggestionDemo />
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
