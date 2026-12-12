/**
 * 给人看的 4 位短号（`#7K3Q`）：从 `requestKey` 稳定派生，同一单永远同一个（用户 2026-12-12
 * 「看不懂长串」）。
 *
 * 为什么在 contracts：开场第一行的「单号」、群里的【开工】行、殿抽屉的标题都读它。
 * 各写一份的结果是同一单在三处显示三个号——那不是「短号」，那是三个标识。
 * 纯函数、无依赖：渲染层与主进程都能直接用。
 */
export function shortOrderId(requestKey: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < requestKey.length; index += 1) {
    hash ^= requestKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // 去掉 I／O：()` 与 `0` 之外，`I`／`O` 在等宽字里最容易看错。
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  let rest = hash
  let out = ''
  for (let index = 0; index < 4; index += 1) {
    out += alphabet[rest % alphabet.length]
    rest = Math.floor(rest / alphabet.length)
  }
  return `#${out}`
}
