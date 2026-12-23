import { useEffect, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { MacroReleaseReadResult } from '@capabilities/event-watch/browser'

import { eventTradeClient } from '../read/eventTradeClient'

export type ReleaseWindowView = Readonly<{ state: 'loading' }> | MacroReleaseReadResult

/** 读未来 N 天的丑牛发布级日程（B4a）：按 asOf 现算窗口，60 秒重读。 */
export function useMacroReleaseWindow(days: number): Readonly<{ view: ReleaseWindowView; reload: () => void }> {
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en' : 'zh'
  const [view, setView] = useState<ReleaseWindowView>({ state: 'loading' })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const now = new Date()
      const asOf = now.toISOString()
      const to = new Date(now.getTime() + days * 24 * 60 * 60 * 1_000).toISOString()
      const next = await eventTradeClient.queryMacroReleases({ from: asOf, to, asOf, locale })
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [days, locale, tick])

  return { view, reload: () => setTick((value) => value + 1) }
}
