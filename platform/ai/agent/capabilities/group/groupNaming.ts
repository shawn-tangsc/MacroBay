/**
 * 群任务通用件的命名规则（G0，2026-12-18 从产品 askbot 提到平台能力门面）。
 *
 * 平台不认识任何产品的前缀、旧命名或写手表：前缀、是否带时分、旧命名谓词全部由调用方传入。
 */
export const GROUP_NAME_TITLE_MAX_CHARS = 12

/** 标题里只留中文（去书名号、标点、英文括号内容）——群名里不许有编号或英文长串。 */
function chineseTitleOf(title: string): string {
  return (title.match(/[\u4e00-\u9fa5]+/gu) ?? []).join('')
}

/** 兜底用「标的＋时分」；拿不到标的就只写时分（群名里不出现 id）。 */
function clockOf(now: number): string {
  const date = new Date(now)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/**
 * 群名只写「这单在写什么」，全中文，**不许出现 requestKey、uuid、英文长串**。
 * 顺序：有中文标题 → `<前缀><标题中文前 12 字>[ HH:MM]`；否则 `<前缀><HH:MM>`。
 * `withClock` 默认关闭；产品侧的任务群由调用方决定打开（发帖群带时分，取证群不带）。
 */
export function buildGroupName(input: Readonly<{
  materialTitle?: string
  now: number
  /** 群名前缀（由调用方给出，平台不持有任何业务前缀）。 */
  namePrefix: string
  /** 撞名时算数字指纹用；不传就只按标题＋时分。 */
  requestKey?: string
  /** 这个候选名有没有被别的单占了（占了就加数字后缀）。 */
  isTaken?: (candidate: string) => boolean
  /** 带不带时分（默认 false；有中文标题时生效）。 */
  withClock?: boolean
}>): string {
  const prefix = input.namePrefix
  const zh = chineseTitleOf(input.materialTitle?.trim() ?? '').slice(0, GROUP_NAME_TITLE_MAX_CHARS)
  const clock = clockOf(input.now)
  const withClock = input.withClock ?? false
  const base = zh === ''
    ? `${prefix}${clock}`
    : withClock ? `${prefix}${zh} ${clock}` : `${prefix}${zh}`
  if (input.isTaken === undefined || !input.isTaken(base)) return base
  for (const digits of [2, 3, 4] as const) {
    const candidate = `${base}-${nameFingerprint(input.requestKey ?? '', digits)}`
    if (!input.isTaken(candidate)) return candidate
  }
  return `${base}-${nameFingerprint(input.requestKey ?? '', 6)}`
}

/** requestKey 的十进制数字指纹（FNV-1a，取末 N 位、补零）：两位就够区分同分钟的两单。 */
export function nameFingerprint(requestKey: string, digits: number): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < requestKey.length; index += 1) {
    hash ^= requestKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return String(hash % 10 ** digits).padStart(digits, '0')
}

/**
 * 这一单该用哪个群名、是复用还是新建（一帖一群的唯一判据，调用方不要自己再判一遍）。
 *
 * - 同一 requestKey 重放：复用已落库的群名；
 * - 不同 requestKey：一律新建，撞名按 `buildGroupName` 加后缀；
 * - 旧命名的群：由调用方传入的 `isLegacyName` 判定，不复用。
 */
export function planGroupName(input: Readonly<{
  requestKey: string
  materialTitle?: string
  now: number
  namePrefix: string
  withClock?: boolean
  /** 本单已落库的群名（同一 requestKey 重放时才有）。 */
  storedName?: string
  /** 库里所有已占用的群名（别的单的名字）。 */
  takenNames?: readonly string[]
  /** 旧命名判定：平台不认识任何产品的历史前缀，由调用方传入。 */
  isLegacyName?: (groupName: string) => boolean
}>): Readonly<{ name: string; reuse: boolean; legacySkipped: boolean }> {
  const stored = (input.storedName ?? '').trim()
  const legacySkipped = stored !== '' && (input.isLegacyName?.(stored) ?? false)
  if (stored !== '' && !legacySkipped) return { name: stored, reuse: true, legacySkipped: false }
  const taken = new Set(input.takenNames ?? [])
  // 旧群名也算「已占用」：这一单要的是新名字，不能和老现场同名。
  if (legacySkipped) taken.add(stored)
  return {
    name: buildGroupName({
      ...(input.materialTitle === undefined ? {} : { materialTitle: input.materialTitle }),
      now: input.now,
      namePrefix: input.namePrefix,
      ...(input.withClock === undefined ? {} : { withClock: input.withClock }),
      requestKey: input.requestKey,
      isTaken: (candidate) => taken.has(candidate)
    }),
    reuse: false,
    legacySkipped
  }
}
