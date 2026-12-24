import { useEffect, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'

import { readManualMacroState } from '@capabilities/macro-research/ui'

/**
 * 辰龙工作台「最新宏观解读」卡片（用户 2026-12-25）：
 * 放在「现在·纸面建议」正上方，展示最新一份已发布的宏观解读四段正文（手动 / 每日 / 信号都算）。
 * 读不到、确实没有、读取中三种状态分开；右上角「宏观解读」每生成一份，父层刷新一次。
 */
type View =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; paragraphs: readonly string[] }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

const REFRESH_INTERVAL_MS = 60_000

export function DragonWorkbenchMacroReadLive({ refreshToken }: Readonly<{ refreshToken?: number }>): ReactElement {
  const [view, setView] = useState<View>({ state: 'loading' })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    const load = async (): Promise<void> => {
      const state = await readManualMacroState()
      if (!active) return
      if (state === undefined) {
        setView({ state: 'unavailable' })
        return
      }
      const latest = state.latest ?? state.conclusion ?? null
      if (latest === null || latest.paragraphs.length === 0) {
        setView({ state: 'empty' })
        return
      }
      setView({ state: 'ready', paragraphs: latest.paragraphs })
    }
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refreshToken, reload])

  if (view.state === 'loading') return <LoadingState label="读取中" minHeight={48} />
  if (view.state === 'unavailable') {
    return (
      <p className="macro-read-empty">
        现在拿不到宏观解读
        <button className="go" type="button" onClick={() => { setReload((value) => value + 1) }}>再试一次</button>
      </p>
    )
  }
  if (view.state === 'empty') return <p className="macro-read-empty">还没有宏观解读</p>

  return (
    <div className="macro-read-paragraphs">
      {view.paragraphs.map((paragraph, index) => (
        <p key={index} className={index === 0 ? 'macro-read-lead' : undefined}>{paragraph}</p>
      ))}
    </div>
  )
}
