import { useEffect, useMemo, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import {
  SettingsHubDrawer,
  type SettingsHubCommonSettingsProps,
  type SettingsHubDrawerProps
} from '@capabilities/settings-hub/ui'
import { derivativesText } from '@capabilities/derivatives/ui'

import { productText } from '../../shared/i18n/productText'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { useSourcesUiRuntime } from '../../settings/intelligence-sources/sourcesUiRuntime'

export type SettingsHubMountProps = Readonly<{
  open: boolean
  onClose: () => void
  initialEntry?: SettingsHubDrawerProps['initialEntry']
  /** 每次页面层请求打开都会变；用于重建抽屉的初始入口（关闭/重开不丢当前入口）。 */
  requestKey?: number
}>

/**
 * 产品挂载位：只把产品侧文案、站点级运行时与运行日志需要的已知源/失败码交给 settings-hub。
 * 抽屉壳、导航、模块发现与各能力 settings/ 组件都由 `@capabilities/settings-hub/ui` 持有。
 */
export function SettingsHubMount({ open, onClose, initialEntry, requestKey = 0 }: SettingsHubMountProps): React.ReactElement {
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
    onClose={onClose} />
}
