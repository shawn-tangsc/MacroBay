/**
 * 「生成帖子」按项收的**解析**（2026-12-13，业务侧；不许进群任务运行时）。
 *
 * 只按**行首项名**匹配，不从整段话里猜内容：任务卡里写死「每项一行、行首写项名 + 冒号」，
 * 收口时把成员那一棒原文逐行扫，命中项名就取冒号后的值；后续缩进行并入同一项（多行值不拆散）。
 * 命中不到就是 undefined —— 详情画「未记录」，我们不去原文里猜。
 */
/**
 * 「开工前」15 项（2026-12-13 用户在详情里定的 12 行；2026-12-15 追加痛点／痒点／爽点，项名逐字对齐）：
 * 由巳蛇在写手动笔前一次性交齐，每项一句结论；拿不到的写「读不到：<原因>」，不许留白、不许写「待定」。
 * 心情允许空，其余 14 项缺结论就不许进入写手那一步。
 */
/**
 * 开工前固定项（2026-12-15 用户「开工吧」：把动笔前的痛点／痒点／爽点分析从提示词变成落记录的项）。
 *
 * 顺序固定：… 心情｜体裁｜痛点｜痒点｜爽点。前 12 项是卡面原有项（逻辑大纲单独一棒交，卡里写的是占位）；
 * 后三项是本次新增、**必填**（至少击穿一个由审卡判，解析层只管「有没有写」）。
 */
export const PREP_ITEM_NAMES = Object.freeze([
  '素材', '问题', '受众与标的', '传导', '关键读数', '论证', '简报', '逻辑大纲',
  '钱怎么办', '身份', '心情', '体裁',
  '痛点', '痒点', '爽点'
] as const)

/** 允许空着的项（用户 2026-12-13：心情可以没有）。 */
export const PREP_OPTIONAL_NAMES: readonly PrepItemName[] = Object.freeze(['心情'])

/** 缺了就不许进写手那一步的项（15 项减掉允许空的）。 */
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
 * 审稿结论的**封闭词表**（唯一一处）：新单终审（旧单审卡与大纲/审正文/审标题兼容）都用它认。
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
 *
 * 2026-12-15 真机：巳蛇把结论与理由写成**一行**——「【审正文】 结论：过 理由：正文只加了 3 处表情…」。
 * 旧实现只认整词或「打回类＋冒号」，这种写法一律认不出，续单一直等到超时（读者频道什么都没收到）。
 * 现在额外认「打头那个词」：按词表**最长匹配优先**（「不过」不能被「过」抢走），
 * 且后面必须紧跟分隔（空白／标点／括注／结尾）——「过程太长」不算「过」。
 */
/** 自然说法的审稿结论（§9.28）：只看第一行/首句；驳回/通过都命中或都无/带假设否定疑问不猜。 */
export function naturalReviewVerdictOf(text: string): 'pass' | 'reject' | undefined {
  const cleaned = text.replace(/\*\*/gu, '').trim()
  const firstLine = cleaned.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  if (firstLine === '') return undefined
  const sentence = firstLine.split(/[。！？!?]/u)[0]?.trim() ?? firstLine
  const subject = '(?:终审|审卡与大纲|审卡|审正文|审标题|审稿|正文|大纲|复核|稿子|内容|标题)'
  const reject = new RegExp(`(?:不过|不通过|没通过|未通过|退回|打回|重写|要改|改第\s*\d+\s*(?:处|项|段)?)`, 'u')
  const pass = new RegExp(`(?:^|[，,。！!；;\s：:]|${subject})${subject}?(?:已经|已|都|也)?(?:[:：]\s*)?(?:过(?:了)?|审过|通过(?:了)?|没问题|可以发)(?=$|[，,。！!；;\s])`, 'u')
  const uncertain = /(?:如果|要是|假设|是否|能不能|可不可以|还没|尚未|未过|未通过|但|不过|还要|还需|要改)/u
  const r = reject.test(sentence)
  const p = pass.test(sentence)
  if (r && p) return undefined
  if (r) return 'reject'
  if (uncertain.test(sentence)) return undefined
  if (p) return 'pass'
  return undefined
}

export function reviewWordOf(value: string): string | undefined {
  const bare = value.replace(/\s*[（(][^（）()]*[）)]\s*$/u, '').trim()
  if ((REVIEW_VERDICTS as readonly string[]).includes(bare)) return bare
  const byLength = [...REVIEW_VERDICTS].sort((left, right) => right.length - left.length)
  for (const word of byLength) {
    if (!bare.startsWith(word)) continue
    const rest = bare.slice(word.length)
    if (rest === '') return word
    // 括注：后面只剩标点/空白才算结论（「过（第 2 次审）。」＝过）；
    // 括注后面还有话（「过（第 2 次审）但还要改标题」）不是一句结论，不猜。
    const paren = /^\s*[（(][^（）()]*[）)]\s*(.*)$/u.exec(rest)
    if (paren !== null) {
      if (/^[。．.！!；;，,、\s]*$/u.test(paren[1] ?? '')) return word
      continue
    }
    // 紧接分隔符才算「打头那个判决词」；紧接汉字/字母的（过程、发出去、修改后…）不是结论。
    if (/^[\s：:，,、。.！!；;｜|「【]/u.test(rest)) return word
  }
  return undefined
}

const LINE_PREFIX = /^\s*([^：:\n]{1,12})\s*[：:]\s?(.*)$/u

const isIndented = (line: string): boolean => /^(\s{2,}|\t)/u.test(line)
/** 编号/列表续行（①-⑳、1./1、/1)、-•· 等）：可并进上一项，不把无关散句吞进来。 */
const isListContinuation = (line: string): boolean => /^\s*(?:[\u2460-\u2473]|(?:\d+[.、)）]|[（(]\d+[）)])|[-*•·]\s)/u.test(line)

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
    // 缩进行或编号/列表续行并入上一项（如「论证：」换行后 ①②③ 不缩进）；其它非缩进散句丢掉不猜。
    if (current !== null && (isIndented(rawLine) || isListContinuation(rawLine))) {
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
  return naturalReviewVerdictOf(text) ?? 'unknown'
}

/** 开工卡 15 项：键全在，没交的存 null（详情画「未记录」，不拿正文反推）。 */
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
    // 一步一行前面可能带「【审正文】」「【审标题】」这种标签（2026-12-15 真机：标签与「结论」写在同一行）。
    const line = rawLine.replace(/^\s*【[^】]{1,6}】\s*/u, '')
    const match = LINE_PREFIX.exec(line)
    const name = match?.[1]?.trim() ?? ''
    const value = (match?.[2] ?? '').trim()
    if (name === '结论') {
      current = null
      // 与 postGenerationReview 同一份词表：过／通过／不过／打回…都认，存原词。
      const word = reviewWordOf(value)
      if (word !== undefined) out.verdict = word as ReviewVerdict
      // 单行写法（「结论：过 理由：…」）：理由跟在结论后面，一并收下，详情才有理由可看。
      const inline = /理由\s*[：:]\s*(.+)$/u.exec(value)
      if (inline !== null) {
        const reason = inline[1]!.trim()
        if (reason !== '') out.reason = reason
      }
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

/**
 * 成品按项收的字段（2026-12-14 从服务层下沉到契约层）。
 *
 * 为什么要下沉：`postGenerationDeliveryFields`（契约侧，写库时归一回读）也要用这几张项名表与解析，
 * 早些时候它 import 了服务侧的 `postGenerationTraceFields`，而后者又 import 它——打包产物里
 * contracts 先求值，顶层读 `MATERIAL_SHEET_NAMES` 撞上 TDZ，应用一启动就崩（单元测试各自模块图不同，
 * 看不出来）。项名表与纯解析本来就是形状，放契约层两边都读得到，这条边也就不存在了。
 */

/** 素材单七项（苍鳞那一棒），顺序固定。 */
export const MATERIAL_SHEET_NAMES = Object.freeze([
  '事实句', '原文引句', '读数明细', '来源与链接', '发布时间', '传导', '失效条件'
] as const)
export type MaterialSheetName = typeof MATERIAL_SHEET_NAMES[number]

/** 逻辑大纲六段（写手那一棒），顺序固定。 */
export const OUTLINE_NAMES = Object.freeze(['判断', '数据', '换算', '行动', '成本与门槛', '情绪落点'] as const)
export type OutlineName = typeof OUTLINE_NAMES[number]

/** 按行首「项名：值」收定长清单；续行（缩进）并入上一项。 */
export function namedOf(text: string, names: readonly string[]): Readonly<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const name of names) out[name] = null
  let current: string | null = null
  for (const rawLine of text.split('\n')) {
    // 行首允许 ①②③ 这类序号与空括号标记。
    const matched = /^\s*[①②③④⑤⑥⑦⑧⑨⑩\d.、()（）\s]*([^：:\n]{1,12})\s*[：:]\s?(.*)$/u.exec(rawLine)
    const name = matched?.[1]?.trim() ?? ''
    if (names.includes(name)) {
      current = name
      const value = (matched?.[2] ?? '').trim()
      out[name] = value === '' ? (out[name] ?? null) : value
      continue
    }
    if (current !== null && /^(\s{2,}|\t)/u.test(rawLine)) {
      const more = rawLine.trim()
      if (more !== '') out[current] = out[current] === null ? more : `${out[current]}\n${more}`
    }
  }
  return Object.freeze(out)
}

/** 素材单七项：键全在，没交为 null。 */
export function materialSheetOf(text: string): Readonly<Record<MaterialSheetName, string | null>> {
  return namedOf(text, MATERIAL_SHEET_NAMES) as Readonly<Record<MaterialSheetName, string | null>>
}

/** 逻辑大纲六段：键全在，没写为 null。 */
export function outlineOf(text: string): Readonly<Record<OutlineName, string | null>> {
  return namedOf(text, OUTLINE_NAMES) as Readonly<Record<OutlineName, string | null>>
}

export type ReviewRecord = Readonly<{ verdict: string | null; reason: string | null; rounds: number | null }>

/**
 * 审稿记录的结论：新单终审（final）判 过／不过／不发；旧单卡/正文/标题按原口径兼容读取。
 * 只收枚举值，别的写法一律 null（不猜、不替它解释）。
 */
export function reviewRecordOf(kind: 'card' | 'draft' | 'title' | 'final', text: string): ReviewRecord {
  if (kind === 'card') {
    const verdict = recheckVerdictOf(text)
    const reason = /^[^\n]*?[：:]\s*(.+)$/mu.exec(text)?.[1]?.trim() ?? null
    return Object.freeze({
      verdict: verdict === 'pass' ? '过' : verdict === 'reject' ? '不过' : null,
      reason: verdict === 'unknown' ? null : reason,
      rounds: null
    })
  }
  const parsed = parseReviewOf(text)
  return Object.freeze({
    verdict: parsed.verdict ?? null,
    reason: parsed.reason ?? null,
    rounds: parsed.rounds ?? null
  })
}
