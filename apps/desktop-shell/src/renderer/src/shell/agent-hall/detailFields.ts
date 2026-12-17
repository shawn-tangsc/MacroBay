/**
 * 殿默认详情里的「可见字段」口径（B2b-2b，迁自产品旧默认详情实现）：
 * 只给读者看「可见且两语都解析得出」的格子（契约 `visible` + `labelKeys`）。
 *
 * 值从 `payload` 取（契约是 `payload.fields`）；读口现算的格子（`computedFields`）优先——
 * 它跟着读者时区变，库里不存、也不拿存储里的旧值顶。
 *
 * 规则只看**字符形状**，不看它是不是某个词：布尔走统一的「是/否」，闭集码走声明里的
 * `valueKeys`，没声明映射且带拉丁字母的一律不印（那是内部码，不是读者读法）。
 */
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'

import { latestWorkLogItemOf } from './latest'
import type { HallDeclarations } from './roster'

type Resolve = (key: string, params?: Record<string, string | number>) => string

type FieldShape = Readonly<{
  name: string
  visible?: boolean
  labelKeys?: readonly string[]
  valueKeys?: Readonly<Record<string, string>>
}>

function resolveKey(resolve: Resolve, key: string): string {
  try {
    const text = resolve(key)
    return text === key ? '' : text
  } catch {
    return ''
  }
}

function fieldValueText(
  field: FieldShape,
  raw: unknown,
  resolve: Resolve,
  booleanWords: Readonly<{ yes: string; no: string }>
): string | undefined {
  if (typeof raw === 'boolean') return raw ? booleanWords.yes : booleanWords.no
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  if (typeof raw !== 'string') return undefined
  const mapped = field.valueKeys?.[raw]
  if (mapped !== undefined) {
    // 声明了却解析不出（键写错/漏译）＝这一格没有读者读法：不画，也不退回内部码。
    const text = resolveKey(resolve, mapped)
    return text === '' ? undefined : text
  }
  return /[A-Za-z]/.test(raw) ? undefined : raw
}

export function visibleFieldPairs(
  detail: WorkLogDetail,
  declarations: HallDeclarations,
  resolve: Resolve,
  booleanWords: Readonly<{ yes: string; no: string }>
): readonly Readonly<{ label: string; value: string }>[] {
  const latest = latestWorkLogItemOf(detail.items)
  if (latest === undefined) return []
  const declaration = declarations.find((entry) => entry.actorKey === latest.actorKey)
  if (declaration === undefined) return []
  const payload: Readonly<Record<string, unknown>> = latest.payload ?? {}
  const computed = latest.computedFields
  const pairs: Array<Readonly<{ label: string; value: string }>> = []
  for (const field of declaration.payload.fields) {
    if (field.visible !== true || field.labelKeys === undefined) continue
    const labelKey = field.labelKeys[0]
    if (labelKey === undefined) continue
    const computedValue = computed?.[field.name]
    const value = fieldValueText(
      field,
      computedValue !== undefined ? computedValue : payload[field.name],
      resolve,
      booleanWords
    )
    if (value === undefined || value === '') continue
    const label = resolveKey(resolve, labelKey)
    if (label === '') continue
    pairs.push(Object.freeze({ label, value }))
  }
  return pairs
}
