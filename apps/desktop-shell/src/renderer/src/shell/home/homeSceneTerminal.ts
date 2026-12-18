/**
 * 首页终端的写入器：一行一条、新行插最前（最新在上）。
 *
 * 展示真实流水（主进程环形缓冲上限 100 条）的**全部行**，不按可视高度裁剪、不循环重复填充整屏——
 * 超过可视高度时靠 `.mbh-term` 的 `overflow: auto` 在终端内部滚动（2026-12-18 用户反馈「zsh 列表
 * 不能滚动」）。终端 DOM 只按 `SCENE_TERMINAL_LINE_LIMIT` 丢最旧行，避免无限增长。
 */
import { HALL_STREAM_LIMIT } from '@platform/agent-hall/runtime/hallStreamLog'

export type SceneTerminalLine = Readonly<{ tone: string; text: string }>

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
    const time = document.createElement('span')
    time.className = 'is-dim'
    time.textContent = now()
    const verb = document.createElement('span')
    verb.className = `is-${line.tone}`
    verb.textContent = line.text
    row.appendChild(time)
    row.appendChild(document.createTextNode(' '))
    row.appendChild(verb)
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
      logLine(lines[index % lines.length] ?? { tone: 'dim', text: '' })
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
