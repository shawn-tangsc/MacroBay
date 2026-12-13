/**
 * GDELT 三字段那一问（用户 2026-12-12 定口径，2026-12-13 落码）。
 *
 * 一行三段、纯文本、按 `|` 切——**不要 JSON**（用户明确怕拼接错）。切不出的段留空，
 * 只丢那一段，不判整条失败、不重问；量级缺失时由闸门按「不知道」处理（不推）。
 *
 * 为什么不给模型一个总分让它自己填：串在一个数字里的「多重要」它判不准（实测 94% 挤一档），
 * 三个各自可判的窄字段才分得开；档位怎么用由 `newsSentimentMagnitude.ts` 一处决定。
 */
export const IMPACT_GRADE_SYSTEM = [
  '你只判断三件事，严格按格式回一行：magnitude=1-10 | systemic=是/否 | sensitivity=高/中/低。',
  'magnitude：这条新闻本身的分量（GDELT 原档）。1–3 例行（公告、日常波动）；4–6 一般（一个板块会留意）；7–8 重大（影响主流资产或主流机构）；9–10 系统性（可能改变规则或价格结构）。',
  'systemic：这条新闻的主体是不是系统节点——央行/主权机构、头部交易所、主流稳定币发行方、BTC/ETH 本身、大型上市公司。只判主体，不判影响。',
  'sensitivity：市场会不会因此重新估值。高＝会改仓位或定价；中＝会讨论但不改仓；低＝与市场基本无关。',
  '三条各判各的，互不推导；判不出哪一项就把那一项照原样留空（例如 systemic= ），不要编一个值。'
].join('\n')

export type ParsedImpactGrade = Readonly<{
  /** 1–10；解析不出就是 undefined（不 clamp、不猜）。 */
  magnitude?: number
  systemic?: boolean
  sensitivity?: 'high' | 'medium' | 'low'
  /** 解出来的段数（日志用；不参与判失败）。 */
  segments: number
}>

/** 中文/英文写法都收：模型偶尔回 high/是，那也是答了。 */
const SENSITIVITY: Readonly<Record<string, 'high' | 'medium' | 'low'>> = Object.freeze({
  '高': 'high', high: 'high',
  '中': 'medium', medium: 'medium', '中性': 'medium',
  '低': 'low', low: 'low'
})

/**
 * 解析：只认 `magnitude=… | systemic=… | sensitivity=…` 三段（分隔符 `|` 或 `｜`）。
 * 解不出的段留空——**不拿默认值顶上**，也不因为一段坏了丢掉另外两段。
 */
export function parseImpactGradeAnswer(text: string): ParsedImpactGrade {
  const cleaned = text.replace(/<\|[^>]*\|>/g, '').replace(/\s+/g, ' ').trim()
  const segments = cleaned.split(/[|｜]/).map((segment) => segment.trim())
  const magnitudeMatch = cleaned.match(/magnitude\s*[=:：]\s*(\d{1,2})/i)
  const magnitude = magnitudeMatch === null ? undefined : Number(magnitudeMatch[1])
  const systemicMatch = cleaned.match(/systemic\s*[=:：]\s*(是|否|yes|no|true|false)/i)
  const systemicRaw = systemicMatch?.[1]?.toLowerCase()
  const sensitivityMatch = cleaned.match(/sensitivity\s*[=:：]\s*(高|中|中性|低|high|medium|low)/i)
  const sensitivity = sensitivityMatch === null ? undefined : SENSITIVITY[sensitivityMatch[1]!.toLowerCase()]
  return {
    ...(magnitude !== undefined && Number.isInteger(magnitude) && magnitude >= 1 && magnitude <= 10 ? { magnitude } : {}),
    ...(systemicRaw === undefined ? {} : { systemic: systemicRaw === '是' || systemicRaw === 'yes' || systemicRaw === 'true' }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    segments: segments.length
  }
}
