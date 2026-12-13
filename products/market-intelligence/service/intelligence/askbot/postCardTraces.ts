/** 开工卡解析（2026-12-12，从 postWorkflowPrompts 抽出拆分）：一行一项；缺项 null，不替它编。 */
/** 开工卡（2026-12-12）：一行一项；缺项 null，不替它编。候选/brief/论证/心情等复杂项暂不给值。 */
export type CardTraces = Readonly<{
  material: Readonly<{ title: string; source: string; text: string }> | null
  question: string | null
  audience: Readonly<{ circle: string; ticker: string }> | null
  conduction: Readonly<{ kind: string; basis: string }> | null
  readings: readonly Readonly<{ metric: string; value: string; unit: string; at: string; source: string }>[] | null
  moneyAnswer: string | null
  layout: string | null
  candidates: readonly Readonly<{ n: number; angle: string; reason: string }>[] | null
  brief: Readonly<{ angle: string | null; identity: string | null; layout: string | null }> | null
  arguments: readonly Readonly<{ n: number; text: string; basis: string }>[] | null
  emotion: Readonly<{ reader: string | null; writer: string | null; because: string | null }> | null
}>

const notFilled = (value: string): boolean => value === '' || value === '缺' || value === '未写'

export function parseCardItems(text: string): CardTraces {
  const lines = text.split('\n').map((line) => line.trim())
  const pick = (label: string): string | null => {
    const line = lines.find((item) => item.startsWith(`${label}：`))
    if (line === undefined) return null
    const value = line.slice(label.length + 1).trim()
    return notFilled(value) ? null : value
  }
  const pairs = (line: string | null): readonly string[] =>
    line === null ? [] : line.split(/[｜|]/u).map((part) => part.trim())
  const materialParts = pairs(pick('素材'))
  const audienceParts = pairs(pick('受众'))
  const conductionParts = pairs(pick('传导'))
  const readings = lines.filter((item) => item.startsWith('读数：')).map((item) => {
    const [metric = '', value = '', unit = '', at = '', source = ''] = item.slice(3).trim().split(/\s+/u)
    return Object.freeze({ metric, value, unit, at, source })
  })
  return Object.freeze({
    material: materialParts.length === 0 ? null : Object.freeze({ title: materialParts[0] ?? '', source: materialParts[1] ?? '', text: materialParts.slice(2).join('｜') }),
    question: pick('问题'),
    audience: audienceParts.length === 0 ? null : Object.freeze({ circle: audienceParts[0] ?? '', ticker: audienceParts[1] ?? '' }),
    conduction: conductionParts.length === 0 ? null : Object.freeze({ kind: conductionParts[0] ?? '', basis: conductionParts.slice(1).join('｜') }),
    readings: readings.length === 0 ? null : Object.freeze(readings),
    moneyAnswer: pick('钱怎么办'),
    layout: pick('版面'),
    candidates: parseCandidates(lines),
    brief: parseBrief(lines),
    arguments: parseArguments(lines),
    emotion: parseEmotion(lines)
  })
}

const asPair = (line: string): readonly [string, string] => {
  const parts = line.split(/[｜|]/u).map((part) => part.trim())
  return [parts[0] ?? '', parts.slice(1).join('｜')]
}

/** 候选：三行 `1 观点｜理由`（1..3）。缺一行整项 null——不替它编。 */
function parseCandidates(lines: readonly string[]): readonly Readonly<{ n: number; angle: string; reason: string }>[] | null {
  const items: Array<Readonly<{ n: number; angle: string; reason: string }>> = []
  for (const n of [1, 2, 3]) {
    const line = lines.find((item) => new RegExp(`^${n}\\s+\\S`, 'u').test(item) && item.includes('｜'))
    if (line === undefined) continue
    const [angle, reason] = asPair(line.replace(new RegExp(`^${n}\\s+`, 'u'), ''))
    if (notFilled(angle)) continue
    items.push(Object.freeze({ n, angle, reason }))
  }
  return items.length === 3 ? Object.freeze(items) : null
}

/** 论证：`① 一句｜依据`（①②③）。 */
function parseArguments(lines: readonly string[]): readonly Readonly<{ n: number; text: string; basis: string }>[] | null {
  const marks = ['①', '②', '③']
  const items: Array<Readonly<{ n: number; text: string; basis: string }>> = []
  for (const [index, mark] of marks.entries()) {
    const line = lines.find((item) => item.startsWith(mark))
    if (line === undefined) continue
    const [text, basis] = asPair(line.slice(1).trim())
    if (notFilled(text)) continue
    items.push(Object.freeze({ n: index + 1, text, basis }))
  }
  return items.length === 0 ? null : Object.freeze(items)
}

/** 心情：`心情：读者：…／笔者：…／依据：…`。 */
function parseEmotion(lines: readonly string[]): Readonly<{ reader: string | null; writer: string | null; because: string | null }> | null {
  const line = lines.find((item) => item.startsWith('心情：'))
  if (line === undefined) return null
  const body = line.slice(3)
  const grab = (label: string): string | null => {
    const matched = new RegExp(`${label}[：:]\\s*([^／/]+)`, 'u').exec(body)
    const value = matched?.[1]?.trim() ?? ''
    return notFilled(value) ? null : value
  }
  const reader = grab('读者'), writer = grab('笔者'), because = grab('依据')
  return reader === null && writer === null ? null : Object.freeze({ reader, writer, because })
}

/** 简报：`简报：观点：…／身份：…／版面：…`（brief 五样里可解析的三样）。 */
function parseBrief(lines: readonly string[]): Readonly<{ angle: string | null; identity: string | null; layout: string | null }> | null {
  const line = lines.find((item) => item.startsWith('简报：'))
  if (line === undefined) return null
  const body = line.slice(3)
  const grab = (label: string): string | null => {
    const matched = new RegExp(`${label}[：:]\\s*([^／/]+)`, 'u').exec(body)
    const value = matched?.[1]?.trim() ?? ''
    return notFilled(value) ? null : value
  }
  const angle = grab('观点'), identity = grab('身份'), layout = grab('版面')
  return angle === null && identity === null ? null : Object.freeze({ angle, identity, layout })
}
