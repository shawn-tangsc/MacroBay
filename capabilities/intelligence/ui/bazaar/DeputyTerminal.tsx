import { useEffect, useState, type ReactElement } from 'react'

import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTerminalLine } from './bazaarTerminal'
import { DeputyBadge } from './DeputyBadge'

export type DeputyTerminalProps = Readonly<{
  who: 'qing' | 'mo'
  name: string
  role: string
  status: string
  title: string
  lines: readonly BazaarTerminalLine[]
  animate: boolean
  reducedMotion: boolean
  slot: number
  delayMs: number
  resolveText: BazaarResolveText
}>

type Progress = Readonly<{
  /** 已完整输出的行数。 */
  completed: number
  /** 正在逐字输出的行（尚未完成）；null 表示没有半行。 */
  typing: Readonly<{ line: number; chars: number }> | null
}>

/** 青尾 / 墨尾一块：头像、名字、岗位码、状态、标题、打字机终端与扫描条。 */
export function DeputyTerminal(props: DeputyTerminalProps): ReactElement {
  const { who, name, role, status, title, lines, animate, reducedMotion, slot, delayMs, resolveText: t } = props
  const [progress, setProgress] = useState<Progress>({ completed: 0, typing: null })

  useEffect(() => {
    if (!animate) return undefined
    let line = 0
    let chars = 0
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    setProgress({ completed: 0, typing: null })
    const schedule = (fn: () => void, ms: number): void => {
      timer = setTimeout(() => { if (!cancelled) fn() }, ms)
    }
    const tick = (): void => {
      if (line >= lines.length) return
      const value = lines[line]?.value ?? ''
      chars = Math.min(value.length, chars + 3)
      if (chars >= value.length) {
        line += 1
        chars = 0
        setProgress({ completed: line, typing: null })
      } else {
        setProgress({ completed: line, typing: { line, chars } })
      }
      if (line < lines.length) schedule(tick, 45)
    }
    schedule(tick, delayMs)
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [animate, lines, delayMs])

  const separator = t(bazaarKey('terminal.separator'))
  const renderLine = (label: string, value: string, key: number, caret: boolean): ReactElement => (
    <div className="ln" key={key}>
      <span className="lb">{label}{separator}</span>{value}{caret ? <span className="caret" /> : null}
    </div>
  )

  let terminal: ReactElement
  if (!animate) {
    terminal = <>{lines.map((line, index) => renderLine(line.label, line.value, index, false))}</>
  } else {
    const rows: ReactElement[] = []
    const completedCount = Math.min(progress.completed, lines.length)
    for (let index = 0; index < completedCount; index += 1) {
      const line = lines[index]
      if (line === undefined) continue
      rows.push(renderLine(line.label, line.value, index, false))
    }
    if (progress.typing !== null && progress.typing.line < lines.length) {
      const line = lines[progress.typing.line]
      if (line !== undefined) {
        rows.push(renderLine(line.label, line.value.slice(0, progress.typing.chars), progress.typing.line, true))
      }
    }
    terminal = <>{rows}</>
  }

  return (
    <div className={who === 'qing' ? 'dep qing' : 'dep mo'}>
      <div className="row">
        <DeputyBadge tone={who} animate={animate} reducedMotion={reducedMotion} slot={slot} />
        <div className="who">
          <div className="n">
            {name} <span className="st"><i />{status}</span>
          </div>
          <div className="r">{role}</div>
        </div>
      </div>
      <div className="dep-title">{title}</div>
      <div className="term">{terminal}</div>
      <div className="meter"><i /></div>
    </div>
  )
}
