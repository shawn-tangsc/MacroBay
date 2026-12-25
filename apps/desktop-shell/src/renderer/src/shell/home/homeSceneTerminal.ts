/**
 * 首页终端的写入器：一行一条，**旧行在上、新行追加在底部**。
 *
 * - 初始/重铺：按传入顺序（旧→新）铺满并滚到底部（最新一行）；
 * - 实时新行：追加在底部；读者本来在底部就跟随到底，滚上去看旧行时保持当前视口不跳；
 * - 向上翻页：更早的行 prepend 到顶部，并把 scrollTop 加上新增高度，保持读者正在看的行不动；
 * - 行数由上层分页控制（最近 100 + 每次更早 100，到 24h 最早边界停；业务动作与例行行统一保留 24 小时，行数上限 5000/500），这里不再丢弃行。
 */
import type { HomeTerminalPartKind } from '@platform/home/contracts'

import { actorIdentityColorOf } from '../agent-hall/actorColors'

export type SceneTerminalPart = Readonly<{ kind: HomeTerminalPartKind; text: string }>

export type SceneTerminalLine = Readonly<{
  text: string
  /** §9.18 行发生时刻（已按读者时区格式化）；缺省才回落到注入的 now()。 */
  time?: string
  roleColor?: string
  routine?: true
  parts?: readonly SceneTerminalPart[]
}>

export type SceneTerminalWriter = Readonly<{
  logLine: (line: SceneTerminalLine) => void
  seed: (lines: readonly SceneTerminalLine[]) => void
  prepend: (lines: readonly SceneTerminalLine[]) => void
  clear: () => void
}>

export function createSceneTerminal(terminal: HTMLElement, now: () => string): SceneTerminalWriter {
  const isAtBottom = (): boolean =>
    terminal.scrollHeight - terminal.clientHeight - terminal.scrollTop <= 1

  const createRow = (line: SceneTerminalLine): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'mbh-row'
    if (line.routine === true) row.classList.add('is-routine')
    const identity = line.routine === true ? undefined : actorIdentityColorOf(line.roleColor)
    if (line.routine !== true && identity === undefined) row.classList.add('is-unknown')
    const time = document.createElement('span')
    time.className = 'mbh-row__time'
    time.textContent = line.time ?? now()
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
    return row
  }

  const logLine = (line: SceneTerminalLine): void => {
    const stick = isAtBottom()
    terminal.appendChild(createRow(line))
    // 读者正在底部才跟随新行；滚上去看旧行时保持视口不跳。
    if (stick) terminal.scrollTop = terminal.scrollHeight
  }

  const seed = (lines: readonly SceneTerminalLine[]): void => {
    for (const line of lines) terminal.appendChild(createRow(line))
    terminal.scrollTop = terminal.scrollHeight
  }

  const prepend = (lines: readonly SceneTerminalLine[]): void => {
    if (lines.length === 0) return
    const beforeHeight = terminal.scrollHeight
    const beforeTop = terminal.scrollTop
    const fragment = document.createDocumentFragment()
    for (const line of lines) fragment.appendChild(createRow(line))
    terminal.insertBefore(fragment, terminal.firstChild)
    const added = terminal.scrollHeight - beforeHeight
    // 更早的行插在顶部：把视口补回新增高度，读者正看的那一行保持不动。
    terminal.scrollTop = beforeTop + (added > 0 ? added : 0)
  }

  return Object.freeze({
    logLine,
    seed,
    prepend,
    clear: () => terminal.replaceChildren()
  })
}
