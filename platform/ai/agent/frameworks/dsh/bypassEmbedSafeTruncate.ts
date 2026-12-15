/**
 * 传输前的安全截断（2026-12-12 真机）。
 *
 * 现象：DeepSeek 400 `Failed to parse the request body as JSON:
 * messages[341].content[1].text: unexpected end of hex escape at line 1 column 655951`
 * —— 发出去的请求体在第 342 条消息里被切断，断在 `\uXXXX` 转义中间，整包 JSON 解析失败。
 *
 * 结论（查过代码）：产品侧没有「先 `JSON.stringify` 再 `slice`」的地方；这一刀切在序列化之后、
 * 由宿主侧对超长单条消息的裁剪做掉（我们改不了它）。我们能做到的是两件：
 * 1. **我们自己拼进消息的文本，切在安全处**——不切断代理对、不切在反斜杠转义中间；
 * 2. **单条注入有明确上限**，超了显式标 `[已截断]`，不静默变短。
 *
 * 判据：任何一次截断后，`JSON.stringify({ text })` 都能 `JSON.parse` 回来（这条用例永远为真），
 * 真正能红的是第二条：截断点**不许**留下半个转义（`\u12` 这种残尾即红）。
 */

/** 末尾是否是半个转义：`\`、`\u`、`\u1`、`\u12`、`\u123`（反斜杠本身成对时不算）。 */
export function endsWithBrokenEscape(text: string): boolean {
  let backslashes = 0
  for (let index = text.length - 1; index >= 0 && text[index] === '\\'; index -= 1) backslashes += 1
  // 末尾是奇数个反斜杠 → 最后一对没配上（半个转义的开头）。
  if (backslashes % 2 === 1) return true
  return /\\u[0-9a-fA-F]{0,3}$/u.test(text)
}

/**
 * 把 `text` 截到 `limit` 个字符以内，且切断点保证安全：
 * - 不把代理对（emoji 等）切成两半；
 * - 不在反斜杠转义中间切断（必要时再往前退 1–5 个字符）。
 */
export function safeTruncate(text: string, limit: number): { text: string; truncated: boolean } {
  if (limit <= 0) return { text: '', truncated: text.length > 0 }
  if (text.length <= limit) return { text, truncated: false }
  let cut = limit
  // 代理对：高位代理落在最后一位时退一格。
  const code = text.charCodeAt(cut - 1)
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1
  let head = text.slice(0, Math.max(0, cut))
  // 半个转义：最多退 5 格（`\uXXXX` 全长 6）。
  let guard = 6
  while (endsWithBrokenEscape(head) && guard > 0) {
    head = head.slice(0, -1)
    guard -= 1
  }
  return { text: head, truncated: true }
}
