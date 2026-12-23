import { useEffect, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { MacroReleaseReadResult } from '@capabilities/event-watch/browser'

import { eventTradeClient } from '../read/eventTradeClient'

export type ReleaseWindowView = Readonly<{ state: 'loading' }> | MacroReleaseReadResult

/** 读未来 N 天的丑牛发布级日程（B4a）：按 asOf 现算窗口，60 秒重读。 */
export function useMacroReleaseWindow(days: number, pastDays = 0): Readonly<{ view: ReleaseWindowView; reload: () => void }> {
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en' : 'zh'
  const [view, setView] = useState<ReleaseWindowView>({ state: 'loading' })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const now = new Date()
      const asOf = now.toISOString()
      const from = new Date(now.getTime() - pastDays * 24 * 60 * 60 * 1_000).toISOString()
      const to = new Date(now.getTime() + days * 24 * 60 * 60 * 1_000).toISOString()
      const next = await eventTradeClient.queryMacroReleases({ from, to, asOf, locale })
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [days, pastDays, locale, tick])

  return { view, reload: () => setTick((value) => value + 1) }
}

/**
 * 仅在需要时（短窗口没有下一场）向更宽窗口取下一场已知日程（D6）。
 * 7 天 / 14 天窗口为空时用它找最近的下一个已知日期（如 FOMC 2027-01-27，只给日期行、无 00:00Z）。
 */
export function useNextKnownRelease(days: number, enabled: boolean): ReleaseWindowView | undefined {
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en' : 'zh'
  const [view, setView] = useState<ReleaseWindowView | undefined>(undefined)

  useEffect(() => {
    if (!enabled) {
      setView(undefined)
      return
    }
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
  }, [days, enabled, locale])

  return view
}
