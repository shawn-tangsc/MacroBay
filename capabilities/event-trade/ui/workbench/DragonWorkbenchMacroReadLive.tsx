import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement
} from 'react'
import { createPortal } from 'react-dom'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { macroReadSectionsOf, readManualMacroState } from '@capabilities/macro-research/ui'

/**
 * 辰龙工作台「最新宏观解读」卡片（用户 2026-12-25）：
 * 放在「现在·纸面建议」正上方，展示最新一份已发布的宏观解读四段正文（手动 / 每日 / 信号都算）。
 * 读不到、确实没有、读取中三种状态分开；右上角「宏观解读」每生成一份，父层刷新一次。
 */
type View =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; paragraphs: readonly string[]; dataGaps?: readonly string[]; generatedAt?: string }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

const REFRESH_INTERVAL_MS = 60_000
const STALE_AFTER_MS = 24 * 60 * 60 * 1_000

export function DragonWorkbenchMacroReadLive({ refreshToken, metaHost, onOpenDetail }: Readonly<{
  refreshToken?: number
  /** 卡片标题右边的日期与过期标记挂载点。 */
  metaHost?: HTMLElement | null
  /** 点解读正文时打开对应的宏观解读详情抽屉。 */
  onOpenDetail?: (detail: Readonly<{
    paragraphs: readonly string[]
    dataGaps?: readonly string[]
    generatedAt?: string
  }>, trigger: HTMLElement | null) => void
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
        ...(latest.dataGaps === undefined ? {} : { dataGaps: latest.dataGaps }),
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

  const allSections = macroReadSectionsOf(view.paragraphs)
  const sections = allSections === undefined
    ? undefined
    : allSections.filter(section => section.key === 'conclusion' || section.key === 'why' || section.key === 'pricing')
  const canOpen = onOpenDetail !== undefined
  const open = (trigger: HTMLElement): void => {
    if (onOpenDetail === undefined) return
    onOpenDetail({
      paragraphs: view.paragraphs,
      ...(view.dataGaps === undefined ? {} : { dataGaps: view.dataGaps }),
      ...(view.generatedAt === undefined ? {} : { generatedAt: view.generatedAt })
    }, trigger)
  }
  return (
    <>
      {meta}
      <div
        className={`macro-read-click${canOpen ? '' : ' macro-read-click--static'}`}
        {...(canOpen ? {
          role: 'button',
          tabIndex: 0,
          'aria-label': '查看宏观解读详情',
          onClick: (event: ReactMouseEvent<HTMLDivElement>) => { open(event.currentTarget) },
          onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              open(event.currentTarget)
            }
          }
        } : {})}
      >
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
                key={section.key}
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
      </div>
    </>
  )
}
