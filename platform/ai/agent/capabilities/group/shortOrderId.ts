/**
 * 给人看的 4 位短号（`#7K3Q`）：从 `requestKey` 稳定派生，同一单永远同一个。
 *
 * 开场第一行的「单号」、群里的【开工】行、殿抽屉的标题都读它；纯函数、无依赖：
 * 渲染层与主进程都能直接用。产品 `contracts/shortOrderId` 只做转发。
 */
export function shortOrderId(requestKey: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < requestKey.length; index += 1) {
    hash ^= requestKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // 去掉 I／O：`I`／`O` 在等宽字里最容易看错。
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  let rest = hash
  let out = ''
  for (let index = 0; index < 4; index += 1) {
    out += alphabet[rest % alphabet.length]
    rest = Math.floor(rest / alphabet.length)
  }
  return `#${out}`
}
