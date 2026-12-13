/**
 * 已知专名的中文名（2026-12-13，用户当场看到 BlackRock 被译成「黑石」）。
 *
 * 为什么需要一层代码校正，而不是只靠题面：
 * 题面能降低错译概率，但**专名是事实**——BlackRock 的中文名不是风格问题，写错就是另一家公司
 * （黑石 = Blackstone）。而这条事实在评分链里已经有出处：`entities` 里就是原文写法
 * （`{"name":"BlackRock","kind":"org"}`）。所以这里只做一件事：
 *
 * **原文标题或实体里确实是 BlackRock，而译文里出现了「黑石」这个属于另一家公司的名字 → 换成贝莱德。**
 *
 * 三条边界：
 * 1. 只改**已知会译错**的那几个（表是闭集、可整体替换），不做通用音译；表外的一律不动；
 * 2. 两个名字同时出现（标题里既有 BlackRock 又有 Blackstone）时**不校正**——那一次替换可能改错对象；
 * 3. 不改写法、不加解释、不判译文好坏（内容判断不归代码）；改完照常落库。
 */
export type KnownProperName = Readonly<{
  /** 原文里出现的英文写法（大小写敏感匹配，词界由正则保证）。 */
  english: string
  /** 行业通用的中文名。 */
  chinese: string
  /** 别的公司的中文名被误写进这条时，替换成上面那个。只收「错法是另一家实体」的情况。 */
  mistranslations?: readonly string[]
}>

export const KNOWN_PROPER_NAMES: readonly KnownProperName[] = Object.freeze([
  // BlackRock 与 Blackstone 是两家公司：这两个中文名互串是最常见、也最致命的一类错译。
  { english: 'BlackRock', chinese: '贝莱德', mistranslations: Object.freeze(['黑石']) },
  { english: 'Blackstone', chinese: '黑石' },
  // 产品线：iShares 有通用中文名，也可以保留英文——这里只用于校正「别的名字」，不改写法。
  { english: 'iShares', chinese: '安硕' }
])

function appearsInEnglishTitle(englishTitle: string, english: string): boolean {
  // 词界：前后不是字母，避免 BlackRock 命中 BlackRocksX 这类别的词。
  const pattern = new RegExp(`(^|[^A-Za-z])${english.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}([^A-Za-z]|$)`, 'u')
  return pattern.test(englishTitle)
}

function appearsInEntities(entities: readonly string[] | undefined, english: string): boolean {
  return (entities ?? []).some((name) => name.trim().toLowerCase() === english.toLowerCase())
}

/**
 * 用已判出的实体与原文标题校正译文里的已知专名。没有命中就原样返回（同一个字符串）。
 *
 * @param input.englishTitle 原文标题（这一问的源）
 * @param input.chineseTitle 模型给的译文
 * @param input.entities 已判出的实体（原文写法）
 */
export function correctKnownProperNames(input: Readonly<{
  englishTitle: string
  chineseTitle: string
  entities?: readonly string[]
}>): string {
  let result = input.chineseTitle
  // 两个名字同时出现时不校正：那一次替换可能把对象改错（宁可不改，也不造假）。
  const present = new Set(
    KNOWN_PROPER_NAMES
      .filter((name) => appearsInEnglishTitle(input.englishTitle, name.english) || appearsInEntities(input.entities, name.english))
      .map((name) => name.english)
  )
  for (const name of KNOWN_PROPER_NAMES) {
    if (!present.has(name.english)) continue
    if (name.mistranslations === undefined) continue
    // 另一个实体的名字也在场 → 跳过，避免「本该是黑石」被改成贝莱德。
    const conflicting = KNOWN_PROPER_NAMES.some(
      (other) => other.english !== name.english && present.has(other.english) && other.chinese !== name.chinese
    )
    if (conflicting) continue
    for (const wrong of name.mistranslations) {
      if (result.includes(wrong)) result = result.split(wrong).join(name.chinese)
    }
  }
  return result
}
