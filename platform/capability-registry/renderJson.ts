const PRIMITIVE_LINE = /^\s*(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null),?$/u

/**
 * 把「只含原始值的数组」压成一行（字符串数组/数字数组等）。
 *
 * 只为体积：`capabilityRegistry.ts` 在基线里只许降不许涨；数组里没有对象时逐元素换行没有信息量。
 * 含对象/嵌套数组的数组保持逐行，键集与 JSON 语义一字不变。
 */
export function compactPrimitiveArrays(json: string): string {
  const lines = json.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const open = /^(\s*)((?:"(?:[^"\\]|\\.)*": )?)\[$/u.exec(line)
    if (open === null) {
      out.push(line)
      i += 1
      continue
    }
    const indent = open[1]!
    const prefix = open[2]!
    const closePattern = new RegExp(`^${indent.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\]\\s*,?$`, 'u')
    const items: string[] = []
    let j = i + 1
    let matched = false
    while (j < lines.length) {
      const current = lines[j]!
      if (closePattern.test(current)) {
        matched = items.length > 0
        break
      }
      if (!PRIMITIVE_LINE.test(current)) break
      items.push(current.trim().replace(/,$/u, ''))
      j += 1
    }
    if (!matched) {
      out.push(line)
      i += 1
      continue
    }
    const suffix = /,\s*$/u.test(lines[j]!) ? ',' : ''
    out.push(`${indent}${prefix}[${items.join(', ')}]${suffix}`)
    i = j + 1
  }
  return out.join('\n')
}
