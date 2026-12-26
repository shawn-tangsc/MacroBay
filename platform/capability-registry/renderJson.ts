const PRIMITIVE_LINE = /^\s*(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null),?$/u
const PRIMITIVE_PAIR_LINE = /^\s*("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null),?$/u

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * 把「只含原始值的对象」压成一行：体积优先，键集与 JSON 语义一字不变。
 * 只要有一个值不是原始值（对象 / 数组），该对象保持逐行缩进。
 */
export function compactPrimitiveObjects(json: string): string {
  const lines = json.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const open = /^(\s*)((?:"(?:[^"\\]|\\.)*": )?)\{$/u.exec(line)
    if (open === null) {
      out.push(line)
      i += 1
      continue
    }
    const indent = open[1]!
    const prefix = open[2]!
    const closePattern = new RegExp(`^${escapeRegExp(indent)}\\}\\s*,?$`, 'u')
    const pairs: string[] = []
    let j = i + 1
    let matched = false
    while (j < lines.length) {
      const current = lines[j]!
      if (closePattern.test(current)) {
        matched = pairs.length > 0
        break
      }
      const pair = PRIMITIVE_PAIR_LINE.exec(current)
      if (pair === null) break
      pairs.push(`${pair[1]}: ${pair[2]}`)
      j += 1
    }
    if (!matched) {
      out.push(line)
      i += 1
      continue
    }
    const suffix = /,\s*$/u.test(lines[j]!) ? ',' : ''
    out.push(`${indent}${prefix}{ ${pairs.join(', ')} }${suffix}`)
    i = j + 1
  }
  return out.join('\n')
}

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
    const closePattern = new RegExp(`^${escapeRegExp(indent)}\\]\\s*,?$`, 'u')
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

/** 渲染器统一入口：先把只含原始值的对象压一行，再把只含原始值的数组压一行。 */
export function compactPrimitiveJson(json: string): string {
  return compactPrimitiveArrays(compactPrimitiveObjects(json))
}
