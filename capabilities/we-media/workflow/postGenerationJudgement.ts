/**
 * 第 ⓪ 步 · 取申猴对这条新闻的判读（2026-12-13 用户：**直接调只读工具取已落库的内容，不现问**）。
 *
 * 读口核对（2026-12-13，逐个工具核过）：
 * - `get_news_material(itemId)`：**细判读**在这里。表 `news_material` 一行一个字段，含判读时间、事件类、
 *   实体、量级、系统性、市场敏感度、谁最关心、值不值得深读与理由、这条新闻是什么、影响哪些市场、
 *   传导、读数核对、什么情况下会变、经济影响、要不要转深评与理由；
 * - `get_news_sentiment_item(itemId)`：只有浅字段（标题／来源／发布时间／多空判定／正文摘录），不够这一单用；
 * - `get_latest_conclusion` / `get_market_analysis_context`：是别的读口，不落这条新闻的细判读。
 *
 * 所以这里读 `get_news_material` 的那张表，字段归位复用 `readNewsMaterialsOf`（不另写解析）。
 * 拿不到就如实写原因，**不编、不拿 ask_bot 现问补一份**。
 */
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { currentPostNewsReadPort, type PostNewsMaterialView } from '../contracts/newsPort'
import { newsDatabasePathOf, type PostGenerationMaterial } from '@capabilities/we-media'

/**
 * 判读取不到时的**固定原因码**（用户 2026-12-14：状态不许自由文本）。
 * 给人看的那句原话仍在 `message` 里——码给机器判，句子给人读，两样都不许互相冒充。
 * ```
 * no-item-id   没有 id 也没有标题/发布时间，无从取
 * no-row       按 id 或标题＋时间在库里查不到这条
 * no-fields    查到了这条，但没有可用的判读字段
 * read-failed  读库本身失败（打不开、查询抛错）
 * ```
 */
export const JUDGEMENT_REASONS = Object.freeze(['no-item-id', 'no-row', 'no-fields', 'read-failed'] as const)
export type JudgementReason = typeof JUDGEMENT_REASONS[number]

/** 观点主内容（非新闻）的固定来源说明（§9.9.2）：不编判读、不写成读失败。 */
export const VIEW_ORIGIN_JUDGEMENT_MESSAGE =
  '本条主内容是观点/争议素材（非新闻），没有申猴新闻判读；观点只当观点、不当事实与读数；引用须带 @handle 与原帖链接'

/** §9.45.6 内部分析观点（非 X 博主帖）：署名+来源分析条目，无 @handle/外链。 */
export const INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE =
  '本条主内容是内部分析观点（非新闻、非 X 博主帖），没有申猴新闻判读；观点只当观点、不当事实与读数；引用须用分析师本名+栏目署名与来源分析条目，不新造 @handle/外链、不露内部条目号/快照；数字必须对得上素材单冻结证据，写成判断式短文，不冒充分析师本人'

/** 观点主内容起单：不调 `readJudgementOf`（没有 news itemId），用这条固定说明。 */
export function viewOriginJudgementOf(options: Readonly<{
  internalAnalysis?: boolean
  sourceLabel?: string
}> = {}): PostGenerationJudgement {
  const base = options.internalAnalysis === true
    ? INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE
    : VIEW_ORIGIN_JUDGEMENT_MESSAGE
  const message = options.internalAnalysis === true && options.sourceLabel !== undefined && options.sourceLabel.trim() !== ''
    ? `${base}；本单署名：${options.sourceLabel}`
    : base
  return Object.freeze({
    state: 'unavailable' as const,
    source: 'candidate-view' as const,
    itemId: '',
    message,
    text: ''
  })
}

export type PostGenerationJudgement = Readonly<{
  state: 'available' | 'unavailable'
  /** 取不到的原因码（available 时没有这个键）；四值，别写整句。 */
  reason?: JudgementReason
  /** 读的是哪个口（写进记录，核账用）；观点主内容没有新闻判读，记 candidate-view。 */
  source: 'get_news_material' | 'candidate-view'
  itemId: string
  message?: string
  /** 一行一项的成段判读（给群里与记录看）。 */
  text: string
  /** 细判读没生成、用的是评分判定兜底（2026-12-13 用户：不许写成「申猴没判」）。 */
  fallback?: boolean
  material?: Readonly<Record<string, unknown>>
}>

const lineOf = (label: string, value: string | number | boolean | readonly string[] | undefined): string | undefined => {
  if (value === undefined) return undefined
  if (Array.isArray(value)) return value.length === 0 ? undefined : `${label}：${value.join('、')}`
  if (typeof value === 'boolean') return `${label}：${value ? '是' : '否'}`
  const text = String(value).trim()
  return text === '' ? undefined : `${label}：${text}`
}

/** 事件类原始码 → 人话（用户 2026-12-13：码不许顶到屏幕上）。 */
const EVENT_KIND_TEXT: Readonly<Record<string, string>> = {
  policy: '政策', regulation: '监管', macro: '宏观数据', token: '代币事件',
  unlock: '解锁/解禁', hack: '安全事件', listing: '上币/下架', institutional: '机构动向', market: '盘面异动'
}
const humanEventKindOf = (value: string | undefined): string | undefined => {
  if (value === undefined || value.trim() === '') return undefined
  return EVENT_KIND_TEXT[value.trim().toLowerCase()] ?? '其他事件'
}

/** 申猴确认状态原值 → 写稿口径（原值保留在括号里；缺字段给「未记录」，未知原值照实显示）。 */
const CONFIRMATION_TEXT: Readonly<Record<string, string>> = {
  official: '已确认（官方原文/官方账号发布）',
  'multi-source': '已确认（两个及以上互相独立来源报道）',
  rumor: '未确认（单一来源、匿名信源或未经证实）'
}
const confirmationLineOf = (value: string | undefined): string => {
  const raw = value?.trim() ?? ''
  if (raw === '') return '确认状态：未记录'
  const label = CONFIRMATION_TEXT[raw.toLowerCase()]
  return label === undefined ? `确认状态：未识别（原值 ${raw}）` : `确认状态：${label}（${raw}）`
}

/** 判读字段 → 一行一项（字段名与 `get_news_material` 的返回同一套，不另起词）。 */
export function judgementTextOf(materials: PostNewsMaterialView): string {
  const text = materials.text
  const list = (name: string): readonly string[] | undefined => materials.lists[name]
  const number = (name: string): number | undefined => materials.numbers[name]
  const flag = (name: string): boolean | undefined => materials.booleans[name]
  return [
    lineOf('判读时间', materials.judgedAt),
    lineOf('事件类', humanEventKindOf(text['event_kind'])),
    lineOf('实体', list('entity')),
    lineOf('量级', number('magnitude')),
    lineOf('系统性', flag('systemic')),
    lineOf('市场敏感度', materials.sensitivity),
    lineOf('谁最关心', text['audience']),
    lineOf('这条新闻是什么', text['interpretation_fact']),
    lineOf('影响哪些市场', list('market')),
    lineOf('传导', text['transmission']),
    lineOf('读数核对', text['reading_verdict']),
    lineOf('读数矛盾', flag('reading_contradiction')),
    lineOf('什么情况下会变', text['invalidation']),
    lineOf('经济影响', text['economic_impact']),
    confirmationLineOf(text['confirmation']),
  ].filter((line): line is string => line !== undefined).join('\n')
}

export function readJudgementOf(dataDir: string, material: PostGenerationMaterial): PostGenerationJudgement {
  let itemId = material.itemId.trim()
  const wantTitle = material.title.trim()
  const publishedAt = material.publishedAt.trim()
  /**
   * 没有显式 id 时的**第二档**：标题＋发布时间匹配（±60 秒、独占命中才算）。
   * 判据只有一处（`findItemIdByTitleFrom`，新闻读口与这里共用）；两样都缺才直接说「没有 id」。
   */
  const canMatch = itemId === '' && wantTitle !== '' && publishedAt !== ''
  if (itemId === '' && !canMatch) {
    return Object.freeze({
      state: 'unavailable' as const,
      source: 'get_news_material' as const,
      itemId: '',
      message: wantTitle === ''
        ? '没有 item id，也没有标题，暂无法取细判读'
        : '没有 item id，也没有发布时间，暂无法取细判读',
      reason: 'no-item-id',
      text: ''
    })
  }
  const newsPort = currentPostNewsReadPort()
  if (newsPort === undefined) {
    return Object.freeze({
      state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
      message: '读不到申猴判读：新闻读口没有接上', reason: 'read-failed', text: ''
    })
  }
  let database: import('node:sqlite').DatabaseSync | undefined
  try {
    database = openSqliteDatabase(newsDatabasePathOf(dataDir), { readOnly: true })
    if (canMatch) {
      itemId = newsPort.findItemIdByTitle(database, { title: wantTitle, publishedAt }) ?? ''
      if (itemId === '') {
        return Object.freeze({
          state: 'unavailable' as const,
          source: 'get_news_material' as const,
          itemId: '',
          message: '找不到这条素材（标题＋发布时间没有命中同一条，不挑一条、不回落最近一条）',
          reason: 'no-row',
          text: ''
        })
      }
    }
    // 素材表可能还没建（老库/只有评分行）：读不到就当细判读没生成，走评分判定兜底。
    let materials: PostNewsMaterialView | undefined
    try {
      materials = newsPort.materialsOf(database, itemId)
    } catch {
      materials = undefined
    }
    if (materials === undefined) {
      // 细判读没生成（素材行从 2026-12-13T11:59Z 才开始写）：用评分判定兜底，并写明「用的是评分判定」。
      const fallback = newsPort.fallbackJudgementOf(database, itemId)
      if (fallback !== undefined) {
        return Object.freeze({
          state: 'available' as const, source: 'get_news_material' as const, itemId,
          text: fallback, fallback: true
        })
      }
      return Object.freeze({
        state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
        message: '读不到申猴判读：库里没有这条素材', reason: 'no-row', text: ''
      })
    }
    const text = judgementTextOf(materials)
    if (text === '') {
      return Object.freeze({
        state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
        message: '读不到申猴判读：这条没有可用的判读字段', reason: 'no-fields', text: ''
      })
    }
    return Object.freeze({
      state: 'available' as const,
      source: 'get_news_material' as const,
      itemId,
      text,
      material: Object.freeze({
        ...materials.text,
        ...materials.numbers,
        ...materials.booleans,
        ...materials.lists,
        ...(materials.sensitivity === undefined ? {} : { sensitivity: materials.sensitivity }),
        ...(materials.judgedAt === undefined ? {} : { judgedAt: materials.judgedAt }),
        ...(materials.failed.length === 0 ? {} : { failedFields: materials.failed })
      })
    })
  } catch (error) {
    return Object.freeze({
      state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
      message: `读不到申猴判读：${error instanceof Error ? error.message : String(error)}`,
      reason: 'read-failed',
      text: ''
    })
  } finally {
    try {
      database?.close()
    } catch {
      // 关不掉不影响读到的结果。
    }
  }
}
