/**
 * 「生成帖子」按项收的**解析**（2026-12-13，业务侧；不许进群任务运行时）。
 *
 * 只按**行首项名**匹配，不从整段话里猜内容：任务卡里写死「每项一行、行首写项名 + 冒号」，
 * 收口时把成员那一棒原文逐行扫，命中项名就取冒号后的值；后续缩进行并入同一项（多行值不拆散）。
 * 命中不到就是 undefined —— 详情画「未记录」，我们不去原文里猜。
 */
/**
 * 「开工前」12 项（2026-12-13 用户在详情里定的 12 行，项名逐字对齐）：
 * 由巳蛇在写手动笔前一次性交齐，每项一句结论；拿不到的写「读不到：<原因>」，不许留白、不许写「待定」。
 * 心情允许空，其余 11 项缺结论就不许进入写手那一步。
 */
export const PREP_ITEM_NAMES = Object.freeze([
  '素材', '问题', '受众与标的', '传导', '关键读数', '论证', '简报', '逻辑大纲',
  '钱怎么办', '身份', '心情', '体裁'
] as const)

/** 允许空着的项（用户 2026-12-13：心情可以没有）。 */
export const PREP_OPTIONAL_NAMES: readonly PrepItemName[] = Object.freeze(['心情'])

/** 缺了就不许进写手那一步的项（12 项减掉允许空的）。 */
export const PREP_REQUIRED_NAMES: readonly PrepItemName[] = Object.freeze(
  PREP_ITEM_NAMES.filter((name) => !PREP_OPTIONAL_NAMES.includes(name))
)

export type PrepItemName = typeof PREP_ITEM_NAMES[number]

/**
 * 行首项名的**别名**（2026-12-14）：契约第 12 项由「版面」改为「体裁」，
 * 老单/老技能仍写「版面」——解析一律按别名收，历史行不改写、UI 不另写映射。
 */
export const PREP_ITEM_ALIASES: Readonly<Record<string, PrepItemName>> = Object.freeze({ 版面: '体裁' })

/** 审稿结论只有三种取值（用户 2026-12-13 定）：别的写法一律当没写，不猜。 */
/**
 * 审稿结论的**封闭词表**（唯一一处）：审卡与大纲、审正文、审标题三棒都用它认。
 *
 * 2026-12-14 真机：审正文/审标题两棒写的是「结论：过」「结论：过（第 2 次审）」，旧表只认
 * 发／不发／不继续，verdict 落 null → 详情画「这一单没记」；审卡那格另有一套词表，所以有值。
 * 现在两处共用这一份：**存的是原词**（过／不过／发…），不映射成别的写法。
 */
export const REVIEW_VERDICTS = Object.freeze([
  '发', '可以发', '通过', '过',
  '不发', '不继续', '拒', '拒稿',
  '不过', '打回', '改', '重写', '退回', '修改'
] as const)
export type ReviewVerdict = typeof REVIEW_VERDICTS[number]
/** 判「可以发」的那几个词。 */
export const REVIEW_PUBLISH_WORDS: readonly string[] = Object.freeze(['发', '可以发', '通过', '过'])
/** 判「打回／要改」的那几个词。 */
export const REVIEW_REVISION_WORDS: readonly string[] = Object.freeze(['不过', '打回', '改', '重写', '退回', '修改'])

/**
 * 从「结论：」后面那段原文里认出结论词：先剥**句尾一处括注**（「过（第 2 次审）」＝过），
 * 再按词表认；打回类允许后面跟冒号/逗号继续说（「不过：改三处」）。认不出返回 undefined，不猜。
 */
export function reviewWordOf(value: string): string | undefined {
  const bare = value.replace(/\s*[（(][^（）()]*[）)]\s*$/u, '').trim()
  if ((REVIEW_VERDICTS as readonly string[]).includes(bare)) return bare
  const prefix = /^(不过|打回|改|重写|退回|修改)\s*[：:，,]/u.exec(bare)
  return prefix?.[1]
}

const LINE_PREFIX = /^\s*([^：:\n]{1,12})\s*[：:]\s?(.*)$/u

const isIndented = (line: string): boolean => /^(\s{2,}|\t)/u.test(line)

/** 按项收「开工前」：项名固定、顺序固定；返回命中的项（没命中的键不出现）。 */
export function parsePrepOf(text: string): Readonly<Record<PrepItemName, string>> {
  const out: Partial<Record<PrepItemName, string>> = {}
  let current: PrepItemName | null = null
  const itemOf = (line: string): { name: PrepItemName; value: string } | null => {
    const match = LINE_PREFIX.exec(line)
    const name = match?.[1]?.trim() ?? ''
    const aliased = PREP_ITEM_ALIASES[name]
    if (aliased !== undefined) return { name: aliased, value: (match?.[2] ?? '').trim() }
    if ((PREP_ITEM_NAMES as readonly string[]).includes(name)) return { name: name as PrepItemName, value: (match?.[2] ?? '').trim() }
    return null
  }
  for (const rawLine of text.split('\n')) {
    // 整行先去掉「开工卡：」这个抬头（2026-12-14 真机：写手把整张卡写成一行，项之间用「｜」分隔）。
    const line = rawLine.replace(/^\s*开工卡\s*[：:]\s*/u, '')
    // 一行多段：按「｜」分开，每段是项就开新项，不是项就并进当前项的值（不丢内容）。
    const segments = line.split(/[｜|]/u)
    if (segments.length > 1) {
      for (const segment of segments) {
        const trimmed = segment.trim()
        if (trimmed === '') continue
        const item = itemOf(trimmed)
        if (item !== null) {
          current = item.name
          if (item.value !== '') out[current] = item.value
          continue
        }
        if (current !== null) {
          out[current] = out[current] === undefined ? trimmed : `${out[current]}｜${trimmed}`
        }
      }
      continue
    }
    const item = itemOf(segments[0] ?? '')
    if (item !== null) {
      current = item.name
      if (item.value !== '') out[current] = item.value
      continue
    }
    // 缩进行并入上一项（多行值不拆散）；非缩进的散句不是任何一项的内容，丢掉不猜。
    if (current !== null && isIndented(rawLine)) {
      const value = rawLine.trim()
      if (value !== '') out[current] = out[current] === undefined ? value : `${out[current]}\n${value}`
    }
  }
  return out as Readonly<Record<PrepItemName, string>>
}

/**
 * 初判结论（2026-12-13 用户：先判能不能出帖，不能就到此为止）：
 * 只认「能 / 不能 / 不写」这类开头；写别的算没判，不猜。
 */
export type InitialVerdict = 'ok' | 'refused' | 'unknown'
const INITIAL_LINE = /^(?:初判|能不能出帖|结论)\s*[：:]\s*(.*)$/u

export function initialVerdictOf(text: string): InitialVerdict {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => INITIAL_LINE.test(raw))
  const value = (line === undefined ? text.trim() : (INITIAL_LINE.exec(line)?.[1] ?? '')).trim()
  if (value === '') return 'unknown'
  if (/^(不能|不出|不写|不继续|不值得|拒)/u.test(value)) return 'refused'
  if (/^(能|可以|能出|能写|值得写|值得)/u.test(value)) return 'ok'
  return 'unknown'
}

/** 初判「不写」的原因：冒号后那句原样带回，不编。 */
export function refusalReasonOf(text: string): string {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => INITIAL_LINE.test(raw))
  const value = (line === undefined ? text.trim() : (INITIAL_LINE.exec(line)?.[1] ?? '')).trim()
  return value === '' ? '没写原因' : value
}

/** 复核结论（白鳞过一次开工卡）：过 / 不过；写别的算没写清。 */
export type RecheckVerdict = 'pass' | 'reject' | 'unknown'
const RECHECK_LINE = /^(?:复核|审卡与大纲|审卡|结论)\s*[：:]\s*(.*)$/u

export function recheckVerdictOf(text: string): RecheckVerdict {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => RECHECK_LINE.test(raw))
  const value = (line === undefined ? text.trim() : (RECHECK_LINE.exec(line)?.[1] ?? '')).trim()
  if (value === '') return 'unknown'
  if (/^(不过|退回|改|重写|打回)/u.test(value)) return 'reject'
  if (/^(过|通过|可以)/u.test(value)) return 'pass'
  return 'unknown'
}

/** 开工卡 12 项：键全在，没交的存 null（详情画「未记录」，不拿正文反推）。 */
export function prepRecordOf(text: string): Readonly<Record<PrepItemName, string | null>> {
  const parsed = parsePrepOf(text)
  const out: Record<string, string | null> = {}
  for (const name of PREP_ITEM_NAMES) out[name] = parsed[name] ?? null
  return out as Readonly<Record<PrepItemName, string | null>>
}

/** 关键项缺了哪些：没交、空、写「缺」或「待定」都算缺（「读不到：原因」算有结论）。 */
export function prepMissingOf(prep: Readonly<Record<string, string | null | undefined>>): readonly string[] {
  return PREP_REQUIRED_NAMES.filter((name) => {
    const value = (prep[name] ?? '').trim()
    return value === '' || value === '缺' || value === '待定'
  })
}

export type ReviewParsed = Readonly<{
  verdict?: ReviewVerdict
  reason?: string
  /** 改稿轮次：整数（「第 3 轮」「3」都收）；取不到就是没有，不猜。 */
  rounds?: number
}>

/** 「第 3 轮」「3」→ 3；不是数字就 undefined（不截一半、不猜）。 */
const roundsOf = (value: string): number | undefined => {
  const digits = /\d+/u.exec(value)
  if (digits === null) return undefined
  const number = Number(digits[0])
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined
}

/** 按项收「产物」：结论（发/不发/不继续）、理由、改稿轮次；结论不在三值内就不收。 */
export function parseReviewOf(text: string): ReviewParsed {
  const out: { verdict?: ReviewVerdict; reason?: string; rounds?: number } = {}
  let current: 'reason' | 'rounds' | null = null
  for (const rawLine of text.split('\n')) {
    const match = LINE_PREFIX.exec(rawLine)
    const name = match?.[1]?.trim() ?? ''
    const value = (match?.[2] ?? '').trim()
    if (name === '结论') {
      current = null
      // 与 postGenerationReview 同一份词表：过／通过／不过／打回…都认，存原词。
      const word = reviewWordOf(value)
      if (word !== undefined) out.verdict = word as ReviewVerdict
      continue
    }
    if (name === '理由') {
      current = 'reason'
      if (value !== '') out.reason = value
      continue
    }
    if (name === '改稿轮次' || name === '轮次') {
      current = 'rounds'
      const parsed = roundsOf(value)
      if (parsed !== undefined) out.rounds = parsed
      continue
    }
    if (current === 'reason' && isIndented(rawLine)) {
      const more = rawLine.trim()
      if (more !== '') out.reason = out.reason === undefined ? more : `${out.reason}\n${more}`
    }
  }
  return out
}
