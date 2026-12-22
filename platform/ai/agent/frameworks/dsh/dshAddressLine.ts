/**
 * 从子进程的 stdout 里取地址：它启动后会打印一行 `dsh web: http://127.0.0.1:<port>/…`。
 *
 * 两条约束都在这里落地（设计稿 §2.1）：
 *  - **地址只从 stdout 解析**：不写死端口、不扫端口；那一行可能被拆成多块到达，所以要留尾巴；
 *  - 尾巴**有界**：长跑的进程 stdout 不能一直攒在内存里（超过上限只留最后一小段）。
 *
 * 单独成模块是为了可单测：拆块、脏输出、端口不可解析都不该靠真起进程来验。
 */
export type AddressLine = Readonly<{ url: string; port: number }>

const ADDRESS_LINE = /dsh web:\s+(https?:\/\/\S+)/
const TAIL_LIMIT = 4_096
const TAIL_KEEP = 1_024

/** 追加一块 stdout，返回应该继续保留的尾巴。 */
export function appendStdoutTail(tail: string, chunk: string): string {
  const next = `${tail}${chunk}`
  return next.length > TAIL_LIMIT ? next.slice(-TAIL_KEEP) : next
}

/**
 * 找到那一行就返回它；还没出现就返回 null（不猜端口）。
 * 端点不可解析时 `port` 给 0 —— 调用方据此给具名失败 `address-unparsable`，而不是当成「还没打印」继续等。
 */
export function parseAddressLine(tail: string): AddressLine | null {
  const match = ADDRESS_LINE.exec(tail)
  if (match === null) return null
  const url = match[1] as string
  // 行可能被拆块：`http://127.0.0.1:` 这种尾巴后面还会来端口，继续等下一块，
  // 不许把它当成「不可解析」当场判死（真机上一次启动失败就够烦了）。
  if (/^https?:\/\/[^\s/]+:$/.test(url)) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { url, port: 0 }
  }
  const port = Number(parsed.port)
  return { url, port: Number.isInteger(port) && port > 0 ? port : 0 }
}
