/**
 * 首页终端的写入器：一行一条，**最新在上、越往下越旧**（seq 降序）。
 *
 * - 初始/重铺：按传入顺序（新→旧）自上而下铺满，滚到顶部（最新一行）；
 * - 实时新行：从顶部进入；读者停在顶部就跟随最新，滚下去看旧行时补回新增高度保持视口不跳；
 * - 向下翻页：更早的行追加在底部，不改变已读行的位置；
 * - 行数由上层分页控制（最近 100 + 每次更早 100，到 24h 边界停），这里不再丢弃行。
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
  wrap?: true
  parts?: readonly SceneTerminalPart[]
}>

export type SceneTerminalWriter = Readonly<{
  logLine: (line: SceneTerminalLine) => void
  seed: (lines: readonly SceneTerminalLine[]) => void
  prepend: (lines: readonly SceneTerminalLine[]) => void
  append: (lines: readonly SceneTerminalLine[]) => void
  clear: () => void
}>

export function createSceneTerminal(terminal: HTMLElement, now: () => string): SceneTerminalWriter {
  const isAtTop = (): boolean => terminal.scrollTop <= 8

  const createRow = (line: SceneTerminalLine): HTMLElement => {
    const row = document.createElement('div')
    row.className = 'mbh-row'
    if (line.routine === true) row.classList.add('is-routine')
    if (line.wrap === true) row.classList.add('is-wrap')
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

  const insertTop = (lines: readonly SceneTerminalLine[]): void => {
    if (lines.length === 0) return
    const atTop = isAtTop()
    const beforeHeight = terminal.scrollHeight
    const beforeTop = terminal.scrollTop
    const fragment = document.createDocumentFragment()
    for (const line of lines) fragment.appendChild(createRow(line))
    terminal.insertBefore(fragment, terminal.firstChild)
    const added = terminal.scrollHeight - beforeHeight
    // 读者停在顶部就跟随最新；滚下去看旧行时补回新增高度，保持当前行不动。
    if (!atTop && added > 0) terminal.scrollTop = beforeTop + added
  }

  const logLine = (line: SceneTerminalLine): void => {
    insertTop([line])
  }

  const seed = (lines: readonly SceneTerminalLine[]): void => {
    for (const line of lines) terminal.appendChild(createRow(line))
    terminal.scrollTop = 0
  }

  const prepend = (lines: readonly SceneTerminalLine[]): void => {
    insertTop(lines)
  }

  const append = (lines: readonly SceneTerminalLine[]): void => {
    for (const line of lines) terminal.appendChild(createRow(line))
  }

  return Object.freeze({
    logLine,
    seed,
    prepend,
    append,
    clear: () => terminal.replaceChildren()
  })
}
