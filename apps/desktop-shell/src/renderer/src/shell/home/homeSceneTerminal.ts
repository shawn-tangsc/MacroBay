/**
 * 首页终端的写入器：一行一条、新行插最前（最新在上）。
 *
 * 展示真实流水（主进程环形缓冲上限 100 条）的**全部行**，不按可视高度裁剪、不循环重复填充整屏——
 * 超过可视高度时靠 `.mbh-term` 的 `overflow: auto` 在终端内部滚动（2026-12-18 用户反馈「zsh 列表
 * 不能滚动」）。终端 DOM 只按 `SCENE_TERMINAL_LINE_LIMIT` 丢最旧行，避免无限增长。
 */
import { HALL_STREAM_LIMIT } from '@platform/agent-hall/runtime/hallStreamLog'
import type { HomeTerminalPartKind } from '@platform/home/contracts'

import { actorIdentityColorOf } from '../agent-hall/actorColors'

export type SceneTerminalPart = Readonly<{ kind: HomeTerminalPartKind; text: string }>

export type SceneTerminalLine = Readonly<{
  text: string
  roleColor?: string
  routine?: true
  parts?: readonly SceneTerminalPart[]
}>

export type SceneTerminalSeedOptions = Readonly<{
  /** 示例模式专用：保留旧「循环填充到铺满」样貌；真实模式必须不传（只画传入的行）。 */
  repeatToFill?: boolean
}>

export type SceneTerminalWriter = Readonly<{
  logLine: (line: SceneTerminalLine) => void
  seed: (lines: readonly SceneTerminalLine[], options?: SceneTerminalSeedOptions) => void
  clear: () => void
}>

export function createSceneTerminal(terminal: HTMLElement, now: () => string): SceneTerminalWriter {
  const trimToLimit = (): void => {
    while (terminal.children.length > HALL_STREAM_LIMIT) {
      const last = terminal.lastElementChild
      if (last === null) break
      terminal.removeChild(last)
    }
  }
  const fitDemoFill = (): void => {
    let guard = 0
    while (terminal.children.length > 6 && terminal.scrollHeight > terminal.clientHeight + 2 && guard < 200) {
      const last = terminal.lastElementChild
      if (last === null) break
      terminal.removeChild(last)
      guard += 1
    }
  }
  const logLine = (line: SceneTerminalLine): void => {
    const row = document.createElement('div')
    row.className = 'mbh-row'
    if (line.routine === true) row.classList.add('is-routine')
    const identity = line.routine === true ? undefined : actorIdentityColorOf(line.roleColor)
    if (line.routine !== true && identity === undefined) row.classList.add('is-unknown')
    const time = document.createElement('span')
    time.className = 'mbh-row__time'
    time.textContent = now()
    row.appendChild(time)
    row.appendChild(document.createTextNode(' '))
    const parts = line.parts
    // 分段拼不回原文就按纯文本渲染、不染色（渲染层不搜任何词表）。
    if (parts !== undefined && parts.length > 0 && parts.map((part) => part.text).join('') === line.text) {
      for (const part of parts) {
        if (part.kind === 'failure') {
          const failure = document.createElement('span')
          failure.className = 'mbh-row__failure'
          failure.textContent = part.text
          row.appendChild(failure)
          continue
        }
        if (part.kind === 'title' && identity !== undefined) {
          const title = document.createElement('span')
          title.className = 'mbh-row__title'
          title.style.color = identity
          title.textContent = part.text
          row.appendChild(title)
          continue
        }
        const span = document.createElement('span')
        span.className = part.kind === 'title' ? 'mbh-row__title' : 'mbh-row__result'
        span.textContent = part.text
        row.appendChild(span)
      }
    } else {
      row.appendChild(document.createTextNode(line.text))
    }
    // 读者滚在中间时来新行：不让正在看的行跳位（新行 prepend 在顶部，往下补回一行高度）。
    const scrolled = terminal.scrollTop > 0
    const beforeTop = terminal.scrollTop
    const beforeHeight = terminal.scrollHeight
    terminal.prepend(row)
    if (scrolled) {
      const addedHeight = terminal.scrollHeight - beforeHeight
      if (addedHeight > 0) terminal.scrollTop = beforeTop + addedHeight
    }
    trimToLimit()
  }
  const seed = (lines: readonly SceneTerminalLine[], options: SceneTerminalSeedOptions = {}): void => {
    if (lines.length === 0) return
    // 传入顺序是旧→新；逐条 prepend 后 DOM 里最新行在最上面。真实模式只画这些行，绝不重复。
    for (const line of lines) logLine(line)
    if (options.repeatToFill !== true) return
    let index = 0
    let guard = 0
    while (
      terminal.children.length < HALL_STREAM_LIMIT
      && terminal.scrollHeight <= terminal.clientHeight + 2
      && guard < 80
    ) {
      logLine(lines[index % lines.length] ?? { text: '' })
      index += 1
      guard += 1
    }
    fitDemoFill()
  }
  return Object.freeze({
    logLine,
    seed,
    clear: () => terminal.replaceChildren()
  })
}
