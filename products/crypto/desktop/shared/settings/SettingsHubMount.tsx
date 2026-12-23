import { useEffect, useMemo, useRef, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import {
  SettingsHubDrawer,
  type SettingsHubCommonSettingsProps,
  type SettingsHubDrawerProps,
  registerSettingsHubHost,
  type SettingsHubOpenRequest
} from '@capabilities/settings-hub/ui'
import { derivativesText } from '@capabilities/derivatives/ui'

import { productText } from '../i18n/productText'
import { intelligenceSourcesClient } from '@capabilities/data-sources/ui'
import { useSourcesUiRuntime } from '../../settings/intelligence-sources/sourcesUiRuntime'

export type SettingsHubMountProps = Readonly<{
  open: boolean
  onClose: () => void
  initialEntry?: SettingsHubDrawerProps['initialEntry']
  initialFocusTarget?: SettingsHubDrawerProps['initialFocusTarget']
  /** 每次页面层请求打开都会变；用于重建抽屉的初始入口（关闭/重开不丢当前入口）。 */
  requestKey?: number
}>

/**
 * 产品挂载位：只把产品侧文案、站点级运行时与运行日志需要的已知源/失败码交给 settings-hub。
 * 抽屉壳、导航、模块发现与各能力 settings/ 组件都由 `@capabilities/settings-hub/ui` 持有。
 */
export function SettingsHubMount({ open, onClose, initialEntry, initialFocusTarget, requestKey = 0 }: SettingsHubMountProps): React.ReactElement {
  const language = useShellLanguage()
  const runtime = useSourcesUiRuntime()
  const t = productText[language].settings.intelligenceSources
  const [knownSources, setKnownSources] = useState<readonly Readonly<{ sourceId: string; label: string }>[]>()

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    const names = t.sourceNames as Readonly<Record<string, string>>
    void intelligenceSourcesClient.getSettingsView()
      .then((view) => {
        if (cancelled) return
        const byId = new Map<string, string>()
        for (const group of view.groups) {
          for (const provider of group.providers) {
            for (const source of provider.sources) byId.set(source.sourceId, names[source.sourceId] ?? source.displayName)
          }
        }
        setKnownSources([...byId.entries()].map(([sourceId, label]) => ({ sourceId, label })))
      })
      .catch(() => { if (!cancelled) setKnownSources([]) })
    return () => { cancelled = true }
  }, [open, t.sourceNames])

  const commonSettings = useMemo<SettingsHubCommonSettingsProps>(() => ({
    runtime,
    sourcesText: t,
    runLogText: { ...t.syncRun, sourceNames: t.sourceNames },
    ...(knownSources === undefined ? {} : { knownSources }),
    analysisFailureReasons: derivativesText[language].failureReasons
  }), [runtime, t, knownSources, language])

  return <SettingsHubDrawer
    key={`settings-hub-${requestKey}`}
    commonSettings={commonSettings}
    open={open}
    {...(initialEntry === undefined ? {} : { initialEntry })}
    {...(initialFocusTarget === undefined ? {} : { initialFocusTarget })}
    onClose={onClose} />
}

/**
 * 产品根宿主注册器：挂在 crypto 产品页根（dashboard / briefing 两个视图共用）。
 * 挂载时向 settings-hub 注册宿主，卸载时注销；收到请求交给页面层记录 requestKey/entry/focusTarget，
 * 由页面里唯一的 SettingsHubMount 打开同一只抽屉（不叠第二层 SideDrawer）。
 */
export function SettingsHubHost(props: Readonly<{
  onRequest: (request: SettingsHubOpenRequest) => void
  /** WorkspacePageHost 切页签不卸载页面：只在当前页活动时注册，避免隐藏页把单槽宿主顶掉。 */
  active?: boolean
}>): null {
  const onRequestRef = useRef(props.onRequest)
  onRequestRef.current = props.onRequest
  const active = props.active !== false
  useEffect(() => {
    if (!active) return undefined
    return registerSettingsHubHost((incoming) => {
      onRequestRef.current(incoming)
      return true
    })
  }, [active])
  return null
}
