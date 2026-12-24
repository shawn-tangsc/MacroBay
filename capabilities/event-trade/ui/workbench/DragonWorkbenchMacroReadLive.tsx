import { useEffect, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { readManualMacroState } from '@capabilities/macro-research/ui'

/**
 * 辰龙工作台「最新宏观解读」卡片（用户 2026-12-25）：
 * 放在「现在·纸面建议」正上方，展示最新一份已发布的宏观解读四段正文（手动 / 每日 / 信号都算）。
 * 读不到、确实没有、读取中三种状态分开；右上角「宏观解读」每生成一份，父层刷新一次。
 */
type View =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; paragraphs: readonly string[]; generatedAt?: string }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

const REFRESH_INTERVAL_MS = 60_000
const STALE_AFTER_MS = 24 * 60 * 60 * 1_000

type MacroSection = Readonly<{ label: string; paragraphs: readonly string[]; lead?: boolean }>

/** 四段正文按读者顺序拆成带标签的区块；定价段里的空行把「已定价」与「推翻条件」分开。 */
function macroSectionsOf(paragraphs: readonly string[]): readonly MacroSection[] | undefined {
  if (paragraphs.length !== 4) return undefined
  const [conclusion, why, expectation, plan] = paragraphs
  if (conclusion === undefined || why === undefined || expectation === undefined || plan === undefined) return undefined
  const expectationParts = expectation.split(/\n\s*\n/u).map(part => part.trim()).filter(part => part.length > 0)
  const head: MacroSection[] = [
    { label: '结论', paragraphs: [conclusion], lead: true },
    { label: '为什么', paragraphs: [why] }
  ]
  if (expectationParts.length >= 2) {
    return [
      ...head,
      { label: '已定价多少', paragraphs: [expectationParts[0]!] },
      { label: '什么情况推翻', paragraphs: expectationParts.slice(1) },
      { label: '接下来怎么做', paragraphs: [plan] }
    ]
  }
  return [
    ...head,
    { label: '已定价多少与什么情况推翻', paragraphs: [expectation] },
    { label: '接下来怎么做', paragraphs: [plan] }
  ]
}

export function DragonWorkbenchMacroReadLive({ refreshToken, metaHost }: Readonly<{
  refreshToken?: number
  /** 卡片标题右边的日期与过期标记挂载点。 */
  metaHost?: HTMLElement | null
}>): ReactElement {
  const formatTime = useShellTimeFormat()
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
      setView({
        state: 'ready',
        paragraphs: latest.paragraphs,
        ...(latest.generatedAt === undefined ? {} : { generatedAt: latest.generatedAt })
      })
    }
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refreshToken, reload])

  const generatedAt = view.state === 'ready' ? view.generatedAt : undefined
  const generatedMs = generatedAt === undefined ? Number.NaN : Date.parse(generatedAt)
  const expired = Number.isFinite(generatedMs) && Date.now() - generatedMs > STALE_AFTER_MS
  const meta = generatedAt === undefined || metaHost === undefined || metaHost === null ? null : createPortal(
    <>
      <span className="macro-read-date">{formatTime(generatedAt)}</span>
      {expired ? <span className="chip bad">过期</span> : null}
    </>,
    metaHost
  )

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

  const sections = macroSectionsOf(view.paragraphs)
  return (
    <>
      {meta}
      {sections === undefined ? (
        <div className="macro-read-paragraphs">
          {view.paragraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      ) : (
        <div className="macro-read-sections">
          {sections.map((section) => (
            <div
              key={section.label}
              className={`macro-read-section${section.lead === true ? ' macro-read-section--lead' : ''}`}
            >
              <span className="macro-read-label">{section.label}</span>
              <div className="macro-read-section__body">
                {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
