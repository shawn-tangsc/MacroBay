/**
 * 「生成帖子」的正文切分（2026-12-13 提到 contracts 共用一份）：
 * 手机推送与殿里详情都从**同一处**切稿，不许各写一套。
 *
 * 只按结构标记切，不判内容：
 * ```
 * 有【正文】…【回执】  取中间那段
 * 只有【正文】         取到末尾
 * 没有标记             整条原文当稿子（宁可多，不许丢）
 * ```
 * 帖子 = 第一行标题 + 其余正文；第一行像一句话（以句末标点收尾）就不是标题，整条当正文。
 */
/** 手机端纯文本：去掉 Markdown 标记（标题井号、加粗、分隔线、引用、行内代码）。 */
/**
 * 零处理（用户 2026-12-14）：「不要去处理我的内容」——读者的原话与引用的原文一律原样，
 * 不截断、不摘要、不改写、不规范化（不合并空行、不去 Markdown/emoji、不转全半角）。
 *
 * 保留这个名字只是为了让旧调用点继续编译；它现在什么都不做。
 * 唯一允许的转换是「渠道只收纯文本」那一处：在推送出口一次性转，并记日志、原样正文另存（见 notifier 的 channelPlainTextOf）。
 */
export function plainPostText(text: string): string {
  return text
}

export function postBodyOfStep(text: string): string {
  const cleaned = plainPostText(text)
  const marker = '【正文】'
  const start = cleaned.indexOf(marker)
  const sectionAt = (value: string, extra: readonly string[]): number => {
    const markers = ['【回执】', ...extra]
    let earliest = -1
    for (const item of markers) {
      let from = 0
      for (;;) {
        const at = value.indexOf(item, from)
        if (at < 0) break
        const lineStart = at === 0 || value[at - 1] === '\n'
        if (lineStart) {
          if (earliest < 0 || at < earliest) earliest = at
          break
        }
        from = at + item.length
      }
    }
    return earliest
  }
  if (start < 0) {
    const end = sectionAt(cleaned, ['【标题】'])
    return stripDeliveryNotesOf(end >= 0 ? cleaned.slice(0, end) : cleaned)
  }
  const rest = cleaned.slice(start + marker.length)
  const end = sectionAt(rest, ['【标题】'])
  return stripDeliveryNotesOf(end >= 0 ? rest.slice(0, end) : rest)
}

/** `【回执】` 之后那一段（逐字，去掉标记）；没有这一节就是 null（不编）。 */
export function receiptOf(text: string): string | null {
  const cleaned = plainPostText(text)
  const at = cleaned.indexOf('【回执】')
  if (at < 0) return null
  const value = cleaned.slice(at + '【回执】'.length).trim()
  return value === '' ? null : value
}

/**
 * 正文那一棒该进稿子的正文（2026-12-14 用户：切不穷举不完）。
 *
 * 优先取**显式提交的结构化字段** `fields.正文`——交付物与交付话术分开，写手在原文里怎么写
 * 「改动说明」「已交」都进不了稿子；老记录没有这个字段，才回落到按结构标记切（`postBodyOfStep`）。
 */
export function draftBodyOfStep(
  step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }> | undefined
): string {
  const structured = step?.fields?.['正文']
  if (typeof structured === 'string' && structured.trim() !== '') return structured.trim()
  return step === undefined ? '' : postBodyOfStep(step.data)
}

/**
 * 去掉**交付附注**（2026-12-14 真机：推送正文里混进了「（已按审正文意见改两处，重交本单记录）」
 * 「改动说明：…」「已交：墨鳞 · 观点评论 改过的【正文】…」）。
 *
 * 只认结构：这些行本来该进【回执】，写进正文就是交付附注；正文里没有任何一句会以「已交：」开头。
 * 开头那种**整行只有一处括注**（`（已按…改两处，重交本单记录）`）同样去掉——那是给审稿看的说明。
 */
function stripDeliveryNotesOf(body: string): string {
  const NOTE_LINE = /^\s*(?:已交|改动说明|改稿说明|修订说明)\s*[：:]/u
  const onlyParenthetical = /^\s*[（(][^（）()]*[）)]\s*$/u
  const lines = body.split('\n')
  const kept: string[] = []
  for (const line of lines) {
    if (NOTE_LINE.test(line)) break // 交付附注之后写的都是交接话，不是正文
    // 正文开头那种整行括注：只在还没有实质内容时丢（正文中间的括号属正常写法，不动）。
    if (kept.every((keptLine) => keptLine.trim() === '') && onlyParenthetical.test(line)) continue
    kept.push(line)
  }
  return kept.join('\n').trim()
}

/** 帖子 = 第一行标题 + 其余正文（推送要「上面有标题」，正文里不再重复那一行）。 */

export function splitPostOf(post: string): Readonly<{ title: string; body: string }> {
  const lines = post.split('\n')
  const firstIdx = lines.findIndex((line) => line.trim() !== '')
  if (firstIdx < 0) return { title: '', body: '' }
  const first = lines[firstIdx]!.trim()
  // 第一行像一句话（以句末标点收尾）就不是标题：整条当正文，标题交给调用方回落新闻标题。
  if (/[。！？.!?]$/u.test(first)) return { title: '', body: post.trim() }
  return {
    title: first,
    body: lines.slice(firstIdx + 1).join('\n').trim()
  }
}

/**
 * 某一步原文里**单独给的标题**（用户 2026-12-13：标题由写手在正文那一步写完再给，巳蛇只审）。
 *
 * 认四种写法（按优先级；取不到就是空串——调用方回落，不编标题）：
 * ```
 * ① `【标题】<成品那句>`（成品另起一行也认）；
 * ② `标题：<句>` 行（不要求行首，但「审标题：」不算）；
 * ③ 选了哪一条：`选：候选N`／`选定：候选N`／`我选的是候选N`／直接写整句；
 * ④ 只有候选：候选 1（不把三候选整块当标题）。
 * ```
 *
 * `options.candidates` 让调用方把草稿与审稿的候选合并（2026-12-14 真机：候选写在草稿、
 * 选择写在审稿，各看各的会选错候选）；`allowCandidateFallback: false` 用于先只认显式选择，
 * 免得草稿的「候选 1 兜底」压过审稿里点了名的那条。
 */
export type TitleOptions = Readonly<{
  allowCandidateFallback?: boolean
  candidates?: Map<string, string>
}>

/** 一行里出现「候选N」：那是候选表／候选块，不是成品句。 */
const LOOKS_LIKE_CANDIDATES = /候选\s*[1-9１-９一二三四五六七八九]/u

/**
 * §9.31 交接/计划/元叙述话不是成品标题（只按结构/格式识别，不判标题内容好坏）。
 * 12:08 真机：「收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。」
 */
const TITLE_META_OR_PLAN_PATTERNS: readonly RegExp[] = [
  /^(?:收到|好的|好嘞|明白|OK|ok)(?:$|[\s，,。.!！:：])/u,
  /^(?:这一棒交|这棒交|本棒交|这一轮交|本轮交|我会先|我先|接下来|现在开始|开始写|稍后|马上|下面我)/u,
  /^(?:已经|已)\s*(?:交进|交到|提交|交|放|写进)/u,
  /(?:这一棒|这棒|本棒|本轮|这一轮)\s*(?:交|交付)/u,
  /我会先|我先(?:按|看|拟|列|核对|查|写|把)/u,
  /(?:拟|列)出?\s*[两二三3]?\s*个?\s*候选/u,
  /核对[^。\n]{0,40}(?:再|然后)[^。\n]{0,20}选/u,
  /(?:马上|随后|稍后|下面)\s*(?:交|给|写|发)/u
]

/** §9.28/§9.31 单项标题校验：拒收交接话/计划话/占位格式（不判标题好坏）；有效返回标题，无效 undefined。 */
export function postTitleOf(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.replace(/^【标题】\s*/u, '').replace(/\s*【标题】$/u, '').trim()
  if (cleaned === '') return undefined
  if (/^(?:已交|已提交|单号)(?:$|[：:（(\s])/u.test(cleaned)) return undefined
  if (cleaned.includes('单号 postgen:')) return undefined
  if (/^postgen:/u.test(cleaned)) return undefined
  if (/^[（(][^（）()]*[）)]$/u.test(cleaned)) return undefined
  // §9.35/#83 交付形状：通用标签/占位（「标题候选」「标题」「候选」及编号形式）不是成品标题；不是内容词表。
  if (/^(?:标题(?:候选)?|候选)(?:\s*[#＃]?\s*[0-9一二三四五六七八九十]+)?\s*[：:]?$/u.test(cleaned)) return undefined
  // §9.47.1 只认评审结论结构形状（不是标题好坏词表）：过/通过/不过/打回起头的结论、箭头结论、字符数注记。
  if (TITLE_REVIEW_RESULT_PATTERNS.some((pattern) => pattern.test(cleaned))) return undefined
  if (TITLE_META_OR_PLAN_PATTERNS.some((pattern) => pattern.test(cleaned))) return undefined
  return cleaned
}
const cleanPostTitleOf = (value: string): string => postTitleOf(value) ?? ''

/** 评审结论/批注的结构形状（§9.47.1）：不是标题词表，按结论行结构与箭头结论拒收。 */
const TITLE_REVIEW_RESULT_PATTERNS: readonly RegExp[] = [
  /^(?:结论|审稿结论|最终结论|标题核对)\s*[：:]/u,
  /^(?:过|通过|不过|打回)(?:$|[（(。.:：，,\s])/u,
  /(?:→|->)\s*(?:过|通过|不过|打回)(?:$|[（(。.:：，,\s])/u,
  /[（(]\s*\d+\s*字符\s*[）)]/u
]

function stripTitleQuotes(value: string): string {
  const matched = /^([「『“"])([\s\S]*)([」』”"])$/u.exec(value.trim())
  return matched === null ? value.trim() : (matched[2] ?? '').trim()
}

/**
 * A107 终审原文里只认明确标注「最终标题：…」的这一行作为标题来源；「标题：<原题>（38 字符）→ 过…」
 * 是审稿评语，不是成品标题；明确「最终标题：「…」」引用也认。仍须过 postTitleOf。
 */
export function finalReviewTitleOf(text: string): string | undefined {
  const cleaned = plainPostText(text)
  for (const line of cleaned.split('\n').map((raw) => raw.trim())) {
    const matched = /(?:^|[^一-龥])最终标题\s*[：:]\s*(.+)$/u.exec(line)
    if (matched === null) continue
    const value = cleanPostTitleOf(stripTitleQuotes(matched[1] ?? ''))
    if (value !== '') return value
  }
  return undefined
}

/** §9.47.1 成品标题行只认 `【标题】<成品>`（或下一行成品句）；`标题：`/候选/评语行都不认。 */
export function titleMarkerOf(text: string): string | undefined {
  const lines = plainPostText(text).split('\n').map((raw) => raw.trim())
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (!line.startsWith('【标题】')) continue
    const inline = line.slice('【标题】'.length).trim()
    const inlineValue = cleanPostTitleOf(inline)
    if (inlineValue !== '' && !LOOKS_LIKE_CANDIDATES.test(inlineValue)) return inlineValue
    if (inline === '') {
      const next = lines.slice(index + 1).find((entry) => entry !== '')
      if (next !== undefined && !next.startsWith('【') && !LOOKS_LIKE_CANDIDATES.test(next) && !/^[（(]情绪/u.test(next)) {
        const nextValue = cleanPostTitleOf(next)
        if (nextValue !== '') return nextValue
      }
    }
  }
  return undefined
}

/**
 * §9.47.1 单点「标题成品行」判据：只认 `【标题】<成品>` 行（或下一行成品句）并过 postTitleOf；
 * 交接/计划话、候选表、评语/`标题：`泛行一律 undefined（不拿正文首句顶替）。
 */
export function deliveredTitleOf(text: string): string | undefined {
  return titleMarkerOf(text)
}

export function titleOfReviewStep(text: string, options: TitleOptions = {}): string {
  const cleaned = plainPostText(text)
  const lines = cleaned.split('\n').map((line) => line.trim())
  const candidates = options.candidates ?? new Map<string, string>()
  /**
   * 三条候选逐条收（2026-12-14 真机：写手把「【标题】」当成小标题，候选另起行、
   * 「选：候选1」写的是候选号而不是成品句）。候选行两种写法都认：
   * `候选1：<句子>`（情绪另起一行）与 `候选1（惊）：<句子>`。
   */
  const candidateLine = /^候选\s*([1-9１-９一二三四五六七八九])\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*(.+)$/u
  for (const trimmed of lines) {
    const matched = candidateLine.exec(trimmed)
    if (matched === null) continue
    const key = candidateNumber(matched[1] ?? '')
    const value = (matched[2] ?? '').replace(/[（(]\s*情绪\s*[：:].*?[）)]\s*$/u, '').trim()
    const cleanedValue = cleanPostTitleOf(value)
    if (key !== '' && cleanedValue !== '' && !candidates.has(key)) candidates.set(key, cleanedValue)
  }
  // 审标题原文里点名的最终标题（2026-12-25：如「标题我审的是选定的那句「…」」）；「审标题：」抬头不算。
  for (const trimmed of lines) {
    if (/^审标题\s*[：:]/u.test(trimmed)) continue
    // 审稿里标题可能再带内层引号（「服了，骗子顶个「官方」就卷走…」）：贪心取到本行最后一个右引号。
    const quoted = /标题[^「\n]*「(.+)」/u.exec(trimmed)
    if (quoted === null) continue
    const value = cleanPostTitleOf(quoted[1] ?? '')
    if (value !== '') return value
  }
  // ① 首行标记式交付：`【标题】<成品那句>`；成品另起一行也认（真机两种都出现过）。
  for (const [index, trimmed] of lines.entries()) {
    if (!trimmed.startsWith('【标题】')) continue
    const value = cleanPostTitleOf(trimmed.slice('【标题】'.length))
    if (value !== '' && !LOOKS_LIKE_CANDIDATES.test(value)) return value
    if (value === '') {
      // 下一行非空、且不是候选行／情绪标注／交接话 → 那就是成品句。
      const next = lines.slice(index + 1).find((line) => line !== '')
      if (next !== undefined && !LOOKS_LIKE_CANDIDATES.test(next) && !/^[（(]情绪/u.test(next)) {
        const cleanedNext = cleanPostTitleOf(next)
        if (cleanedNext !== '') return cleanedNext
      }
    }
  }
  // ② 「标题：」行（旧写法，行内任意位置）。**「审标题：」不算**：那是审稿那一棒的抬头，
  //   取它会把整句审稿结论当标题（2026-12-14 记录里就出现过「过，选候选 2「…」」这种标题）。
  //   判据只看「标题」前一个字是不是汉字：是汉字就是别的词（审标题／主标题…）。
  for (const trimmed of lines) {
    const matched = /(?:^|[^一-龥])标题\s*[：:]\s*(.+)$/u.exec(trimmed)
    if (matched === null) continue
    const value = cleanPostTitleOf(matched[1] ?? '')
    if (value !== '') return value
  }
  // ③ 三候选里自选：`选定：<哪条>`；写候选号（含「我选的是**候选2**」）就取那一条的句子。
  const pickedNumber = /(?:选定|选)(?:的是|定|了)?\s*候选\s*([1-9１-９一二三四五六七八九])/u.exec(cleaned.replace(/\*\*/gu, ''))
  if (pickedNumber !== null) {
    const hit = candidates.get(candidateNumber(pickedNumber[1] ?? ''))
    const cleanedHit = cleanPostTitleOf(hit ?? '')
    if (cleanedHit !== '') return cleanedHit
  }
  const picked = /^\s*(?:选定|选)\s*[：:]\s*(.+)$/mu.exec(cleaned)
  if (picked !== null) {
    const raw = (picked[1] ?? '').trim()
    const byNumber = /^候选\s*([1-9１-９一二三四五六七八九])/u.exec(raw)
    if (byNumber !== null) {
      const hit = candidates.get(candidateNumber(byNumber[1] ?? ''))
      const cleanedHit = cleanPostTitleOf(hit ?? '')
      if (cleanedHit !== '') return cleanedHit
    }
    const cleanedRaw = cleanPostTitleOf(raw)
    if (cleanedRaw !== '') return cleanedRaw
  }
  // ④ 只剩候选：取候选 1。先认显式选择时这一级关掉。
  return options.allowCandidateFallback === false ? '' : cleanPostTitleOf(candidates.get('1') ?? '')
}

const NUMBER_BY_DIGIT: Readonly<Record<string, string>> = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', '１': '1', '２': '2', '３': '3', '４': '4', '５': '5', '６': '6', '７': '7', '８': '8', '９': '9' }
const candidateNumber = (raw: string): string => NUMBER_BY_DIGIT[raw] ?? raw

/**
 * 帖子 = 写手那棒的正文 + 写手在正文之后单独给的标题（用户 2026-12-13 定：标题归小弟，巳蛇只审）。
 *
 * - 标题优先取**写手那一棒**的「标题：」行；写手没给才看审稿（兼容旧记录里巳蛇起标题）；
 *   两边都没有就退回 `splitPostOf` 的旧行为（正文第一行当标题）。
 * - 正文只取写手【正文】包住的那份；若正文里还残留同一行标题（模型没照格式），把它从正文里去掉，
 *   **不许标题在正文里再出现一遍**。
 */
export function postOf(draftText: string, reviewText: string): Readonly<{ title: string; body: string }> {
  const body = postBodyOfStep(draftText)
  // 候选表未必和「选了哪条」在同一棒：草稿交候选、审稿点名。
  // 先扫草稿把候选表填好（审稿只写「选候选3」，句子在草稿里），再各认一次显式选择。
  const candidates = new Map<string, string>()
  const fromDraft = titleOfReviewStep(draftText, { allowCandidateFallback: false, candidates })
  const fromReview = titleOfReviewStep(reviewText, { allowCandidateFallback: false, candidates })
  // **审稿是最后一句话**（2026-12-14 Trezor 真机：写手自选候选1、巳蛇第 2 轮改选候选3，
  // 记录里却按候选1 出了标题）。审稿没点名才用写手那一棒；都没有才回落候选 1。
  const title = fromReview !== '' ? fromReview : fromDraft !== '' ? fromDraft : (candidates.get('1') ?? '')
  if (title === '') return splitPostOf(body)
  const lines = body.split('\n')
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first >= 0 && lines[first]!.trim() === title) {
    return { title, body: lines.slice(first + 1).join('\n').trim() }
  }
  return { title, body: body.trim() }
}

/** §9.35 有效成品下限：正文 trim ≥ 200（与 §9.32 finalReadyOf 同一条）。 */
export const MIN_DRAFT_FOR_READY = 200

/** 正文是否达到有效成品下限（只判长度结构，不判内容）。 */
export function postBodyMeetsMinOf(value: unknown): boolean {
  const body = typeof value === 'string' ? value.trim() : ''
  return body.length >= MIN_DRAFT_FOR_READY
}

/**
 * §9.35 有效成品判据（单一实现）：标题过 postTitleOf（拒交接/计划/元叙述）+ 正文 trim ≥ 200。
 * finalReadyOf 与记录写回共用；空值/交接话/不足 200 不是有效成品。
 */
export function validPostProductOf(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const title = postTitleOf(typeof record.title === 'string' ? record.title : undefined)
  return title !== undefined && postBodyMeetsMinOf(record.body)
}

/**
 * §9.35 记录写回保护：决定这一版实际写入的 `post`。
 * - 只有发布写回（publish）与成稿写口（ready）带 postAuthority；带权限且有效成品可写，无效不写；
 * - 无权限写者：未发布且库里还没有有效成品时，有效成品可写；一旦已发布或已有有效成品，一律不覆盖；
 * - 非成品不覆盖已有有效成品。
 */
export function effectivePostForRecordWriteOf(input: Readonly<{
  latestPost: unknown
  incomingPost: unknown
  publishedPost?: unknown
  published: boolean
  authority?: 'publish' | 'ready'
}>): unknown {
  const incomingValid = validPostProductOf(input.incomingPost)
  const latestValid = validPostProductOf(input.latestPost)
  const publishedValid = validPostProductOf(input.publishedPost)
  const authorized = input.authority === 'publish' || input.authority === 'ready'
  const draftOf = (value: unknown): boolean => {
    if (value === null || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    const title = postTitleOf(typeof record.title === 'string' ? record.title : undefined)
    const body = typeof record.body === 'string' ? record.body.trim() : ''
    return title !== undefined && body !== ''
  }
  const latestDraft = draftOf(input.latestPost)
  if (incomingValid && (authorized || (!input.published && !latestValid && !publishedValid))) return input.incomingPost
  if (authorized) {
    if (input.published) {
      if (publishedValid) return input.publishedPost
      if (latestValid) return input.latestPost
      if (input.publishedPost !== undefined) return input.publishedPost
    }
    if (latestValid) return input.latestPost
    return input.latestPost
  }
  if (input.published) {
    if (publishedValid) return input.publishedPost
    if (latestValid) return input.latestPost
    if (draftOf(input.publishedPost)) return input.publishedPost
    if (latestDraft) return input.latestPost
    if (input.publishedPost !== undefined) return input.publishedPost
    return input.latestPost
  }
  if (latestValid) return input.latestPost
  if (latestDraft) return input.latestPost
  // 没有任何有效/已有成品时，普通写者仍可保留正在形成的记录快照（兼容旧记录/运行中版本）；绝不动已有有效成品。
  return input.incomingPost
}
