/**
 * 单条消息上限（2026-12-12 真机：单条 631KB 在序列化时把请求体撑坏，压缩救不了）。
 *
 * 只截「我们发出去的文本」，按 Unicode 码点切（不会切坏中文/代理对），末尾标明截断；
 * 超了记 `message-truncated`（原大小、保留多少），不许静默。
 */
export const MESSAGE_LIMIT_CHARS = 64 * 1024

export function limitMessageText(
  text: string,
  log?: (event: string, fields?: Record<string, unknown>) => void
): string {
  const points = Array.from(text)
  if (points.length <= MESSAGE_LIMIT_CHARS) return text
  const marker = `\n\n[内容已截断：原 ${Math.ceil(text.length / 1024)} KB]`
  const keep = MESSAGE_LIMIT_CHARS - Array.from(marker).length
  const trimmed = points.slice(0, keep).join('') + marker
  log?.('message-truncated', { originalChars: points.length, keptChars: keep })
  return trimmed
}
