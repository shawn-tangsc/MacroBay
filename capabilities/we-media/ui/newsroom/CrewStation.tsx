import { useEffect, useState, type ReactElement } from 'react'

import {
  crewChainSuffix,
  type CrewContent,
  type CrewLine,
  type NewsroomCrewMember
} from './newsroomCrewModel'
import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

export type CrewStationProps = Readonly<{
  member: NewsroomCrewMember
  content: CrewContent
  index: number
  delayMs: number
  speedMs: number
  typingEnabled: boolean
  resolveText: NewsroomResolveText
}>

function lineSignature(line: CrewLine): string {
  return `${line.labelKey}\u0000${line.value}`
}

/**
 * 单个工位：字徽章 + 名字 + 状态 + 岗位 + 两行文字区 + 进度条（照设计 `.ws`）。
 * 最后一行逐字打字、打完停 1.4s 重打；减少动效时直接展示全文、不显示光标。
 */
export function CrewStation(props: CrewStationProps): ReactElement {
  const { member, content, index, delayMs, speedMs, typingEnabled, resolveText: t } = props
  const lines = content.lines
  const signature = lines.map(lineSignature).join('\u0001')
  const lastIndex = lines.length - 1
  const lastText = lastIndex >= 0 ? (lines[lastIndex] as CrewLine).value : ''
  const [typed, setTyped] = useState(0)

  useEffect(() => {
    setTyped(0)
    if (!typingEnabled || lastText === '') return undefined
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let cursor = 0
    const schedule = (run: () => void, delay: number): void => {
      timer = setTimeout(() => { if (!cancelled) run() }, delay)
    }
    const tick = (): void => {
      cursor += 1
      setTyped(Math.min(cursor, lastText.length))
      if (cursor >= lastText.length) {
        schedule(() => {
          cursor = 0
          setTyped(0)
          schedule(tick, speedMs)
        }, 1400)
      } else {
        schedule(tick, speedMs)
      }
    }
    schedule(tick, delayMs)
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [signature, lastText, typingEnabled, delayMs, speedMs])

  const visibleLast = typingEnabled ? lastText.slice(0, Math.min(typed, lastText.length)) : lastText
  const name = t(newsroomKey(`role.${member.id}`))
  const glyph = t(newsroomKey(`crew.glyph.${member.id}`))
  const post = t(newsroomKey(`crew.post.${member.id}`))
  const chain = member.kind === 'chain' ? crewChainSuffix(t) : ''
  return (
    <div className={`ws t-${member.id}${member.kind === 'chain' ? ' on-chain' : ''}`} data-id={member.id}>
      <div className="ws-top">
        <span className="glyph" style={{ animationDelay: `${index * 0.3}s` }}>{glyph}</span>
        <div className="ws-id">
          <div className="ws-name">
            {name}{' '}
            <span className="st"><i></i><span className="stt">{content.status}</span></span>
          </div>
          <div className="ws-role"><b>{post}</b>{chain}</div>
        </div>
      </div>
      <div className="ws-lines">
        {lines.map((line, lineIndex) => {
          const label = t(line.labelKey)
          if (lineIndex < lastIndex) {
            return <div className="ln" key={`${line.labelKey}-${lineIndex}`}>{label}：{line.value}</div>
          }
          return (
            <div className="ln" key={`${line.labelKey}-${lineIndex}`}>
              {label}：{visibleLast}{typingEnabled ? <span className="caret" /> : null}
            </div>
          )
        })}
      </div>
      <div className="meter">
        <i style={{ animationDelay: `${index * 0.35}s`, animationDuration: `${2.1 + index * 0.25}s` }} />
      </div>
    </div>
  )
}
