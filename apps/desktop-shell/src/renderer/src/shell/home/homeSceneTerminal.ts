/**
 * 首页终端的写入器：一行一条、新行插最前、超过可视高度只留最近几行。
 * 抽出来是为了让引擎本体不超过文件体积门禁，同时让终端追加/重铺共用同一份判据。
 */
export type SceneTerminalLine = Readonly<{ tone: string; text: string }>

export type SceneTerminalWriter = Readonly<{
  logLine: (line: SceneTerminalLine) => void
  seed: (lines: readonly SceneTerminalLine[]) => void
  clear: () => void
}>

export function createSceneTerminal(terminal: HTMLElement, now: () => string): SceneTerminalWriter {
  const trim=(): void => {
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
    terminal.prepend(row)
    trim()
  }
  const seed = (lines: readonly SceneTerminalLine[]): void => {
    if (lines.length === 0) return
    let index = 0
    let guard = 0
    while (terminal.scrollHeight <= terminal.clientHeight + 2 && guard < 80) {
      logLine(lines[index % lines.length] ?? { tone: 'dim', text: '' })
      index += 1
      guard += 1
    }
    trim()
  }
  return Object.freeze({
    logLine,
    seed,
    clear: () => terminal.replaceChildren()
  })
}
