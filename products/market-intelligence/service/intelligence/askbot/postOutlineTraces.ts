/**
 * 大纲／三拍／五段／轮次的解析（2026-12-13 从 postWorkflowPrompts 抽出：那边顶在 500 行门禁上）。
 *
 * 两条真机教训写在这里：
 * ① 回执常常**一行写完**（`结论：过 | 大纲：1 开头：… | 三拍：…`）——先按标签/序号切成行再解析；
 * ② 六步**按形状认**（序号＋短名字＋冒号），不靠词表——真机写的是「开头／转折」，词表认不出就整项丢了。
 *    步名原样保留：写「开头」就记「开头」，不改写成「立卡」。
 */
export type OutlineStep = Readonly<{ n: number; step: string; text: string }>

/** 六步的老词表（只用于「回执自报步名」的兼容显示，解析已改为按形状认）。 */
export const STEP_NAMES = ['立卡', '事实', '断', '观点', '预判', '钩子'] as const
export type OutlineTraces = Readonly<{
  chainSteps: readonly OutlineStep[] | null
  beats: Readonly<{ luo: number; duan: number; shou: number }> | null
  segments: Readonly<Record<string, readonly [number, number]>> | null
  /** 五段只给了段名、没给偏移时记这里（不拿假偏移凑 [start,end]）。 */
  segmentNames?: readonly string[] | null
  /** 回执里自报的改稿轮次（`轮次：第 3 轮`）；没写就是 null。 */
  round?: number | null
}>

/** 块级标签（一行里被 `｜` 挤在一起时，按这些标签切开）。 */
const TRACE_BLOCK_LABELS = [
  '大纲', '三拍', '五段', '轮次', '结论', '开工卡', '素材', '问题', '受众', '标的',
  '传导', '读数', '观点', '论证', '钱怎么办', '身份', '心情', '版面', '候选', '简报'
] as const

/**
 * 把「一行写完的整条回执」拆回多行（2026-12-13 真机）。
 *
 * 那条审稿消息是 `结论：过 | 大纲：1 开头：… | 2 事实：… | 三拍：落=1… | 五段：… | 轮次：第 3 轮`
 * 一行写完的——先按标签断，再交给按行解析的解析器，解析器本身不用为「挤成一行」再写一套。
 * 只在**已知标签**或**序号＋短名**前面断，正文里那些合法的竖线不动。
 */
export function splitTraceBlocks(text: string): string {
  const pattern = new RegExp(
    `[｜|]\\s*(?=(?:${TRACE_BLOCK_LABELS.join('|')})[：:]|\\d+\\s*\\S{1,6}[：:])`, 'gu'
  )
  return text.split('\n').map((line) => line.replace(pattern, '\n')).join('\n')
}

/** 一步的形状：`序号＋短名字＋冒号`（名字原样保留——写「开头」就记「开头」，不改写成「立卡」）。 */
const STEP_SHAPE = /^(\d+)\s*(\S{1,6})\s*[：:]/u

/** 解析六步／三拍／五段／轮次；缺的整项给 null（键由调用方照写）。 */
export function parseOutline(text: string): OutlineTraces {
  const lines = splitTraceBlocks(text).split('\n').map((line) => line.trim())
  // 六步**按形状认**（2026-12-13 真机：回执写的是「开头／转折」，词表认不出就整项丢了）。
  // 形状＝序号＋短名字＋冒号；取 n=1..6，六个齐了才算这一项有值，步名原样保留。
  const shapeSteps = new Map<number, OutlineStep>()
  for (const rawLine of lines) {
    // 第一步常常跟块标签同起一行（`大纲：1 开头：…`）——先把块标签剥掉再按形状认。
    const line = rawLine.replace(/^(大纲|结论|目标)[：:]\s*/u, '')
    const matched = STEP_SHAPE.exec(line)
    if (matched === null) continue
    const n = Number(matched[1])
    if (n < 1 || n > 6 || shapeSteps.has(n)) continue
    const body = line.slice(matched[0].length).trim()
    if (body === '' || body === '缺') continue
    shapeSteps.set(n, Object.freeze({ n, step: matched[2]!, text: body }))
  }
  const ordered = [1, 2, 3, 4, 5, 6].map((n) => shapeSteps.get(n))
  const steps: OutlineStep[] = ordered.every((entry) => entry !== undefined)
    ? ordered as OutlineStep[]
    : []
  const beatsLine = lines.find((line) => line.startsWith('三拍'))
  let beats: OutlineTraces['beats'] = null
  if (beatsLine !== undefined) {
    const num = (key: string): number => {
      const found = new RegExp(`${key}\\s*=\\s*(\\d+)`, 'u').exec(beatsLine)
      return found === null ? NaN : Number(found[1])
    }
    const luo = num('落'), duan = num('断'), shou = num('收')
    beats = [luo, duan, shou].every((value) => Number.isFinite(value)) ? Object.freeze({ luo, duan, shou }) : null
  }
  const segLine = lines.find((line) => line.startsWith('五段'))
  let segments: OutlineTraces['segments'] = null
  let segmentNames: readonly string[] | null = null
  if (segLine !== undefined) {
    const found: Record<string, readonly [number, number]> = {}
    for (const match of segLine.matchAll(/([^\s\[\]：]+)\[(\d+),(\d+)\]/gu)) {
      found[match[1]!] = Object.freeze([Number(match[2]), Number(match[3])] as [number, number])
    }
    segments = Object.keys(found).length === 0 ? null : Object.freeze(found)
    // 只给了段名（`五段：标题／事实／观点／预判／钩子`）：段名照记，偏移不编。
    const names = segLine.replace(/^五段[：:]\s*/u, '').split(/[／/、]/u).map((part) => part.trim()).filter((part) => part !== '')
    segmentNames = names.length === 0 ? null : Object.freeze(names)
  }
  const roundLine = lines.find((line) => line.startsWith('轮次'))
  const roundMatched = roundLine === undefined ? null : /(\d+)/u.exec(roundLine)
  const round = roundMatched === null ? null : Number(roundMatched[1])
  return Object.freeze({
    chainSteps: steps.length === 6 ? Object.freeze(steps) : null,
    segmentNames, round,
    beats, segments
  })
}

