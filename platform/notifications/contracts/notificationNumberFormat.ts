/**
 * 数字参数在**读的那一刻**按语言格式化（契约 v2.42 的第三种参数变体）。
 *
 * 两条硬规矩：
 * - **符号不进正文**：这里只出「绝对值 + 单位」，方向由模板里的「净流出 / 跌 / 放大」说。
 *   所以 `-420_000_000` 与 `420_000_000` 在这里是同一个结果——正负号归文案，不归格式化器。
 * - **只有这一处格式化**：提交时把数字拼成「−4.2 亿美元」就是把语言拍死在数据里，
 *   切语言后历史通知不会跟着变（和作业名冻成一种语言是同一个病）。
 */
import type { NotificationCopyLanguage } from '../../i18n/notificationCopy'

export type NotificationNumberKind = 'usd' | 'pct' | 'multiple' | 'count'

export type NotificationCopyNumber = {
  /** 数值本身；正负号由模板负责，这里只取绝对值。 */
  number: number
  kind: NotificationNumberKind
}

/**
 * 显式精度：**由调用方开口才生效**，不开口就还是老路径。
 *
 * 为什么要它：资金费率读数在 ±0.0004% 到 ±0.03% 之间，默认的「非整数一位小数」会把
 * 0.007514 印成「0.0%」——正文等于没写。但默认值不能改：ETF 净流出、持仓跌幅那些句子
 * 已经发出去过，改默认就是悄悄改所有人的句子。
 *
 * `significantDigits`：按有效数字保留（1..10），多出来的末尾 0 去掉。
 * **只对 `pct` 有意义**：别的单位传了就是形状错，返回 `null` 让整条通知按「数字印不出」
 * 拒收——静默忽略会让调用方以为自己已经拿到了更多位数。
 */
export type NotificationNumberOptions = Readonly<{ significantDigits: number }>

const MAX_SIGNIFICANT_DIGITS = 10
/** `toFixed` 的上限是 100，这里收紧到一个读者能读的位数。 */
const MAX_FRACTION_DIGITS = 20

export function formatNotificationNumber(
  value: NotificationCopyNumber,
  language: NotificationCopyLanguage,
  options?: NotificationNumberOptions
): string | null {
  if (!Number.isFinite(value.number)) return null
  const digits = options === undefined ? undefined : significantDigitBudget(options.significantDigits)
  if (digits === null) return null
  if (digits !== undefined && value.kind !== 'pct') return null
  const magnitude = Math.abs(value.number)
  switch (value.kind) {
    case 'usd':
      return language === 'en-US' ? formatUsdEn(magnitude) : formatUsdZh(magnitude)
    case 'pct':
      return `${digits === undefined ? trim(magnitude) : significant(magnitude, digits)}%`
    case 'multiple':
      return language === 'en-US' ? `${trim(magnitude)}×` : `${trim(magnitude)} 倍`
    case 'count':
      return String(Math.round(magnitude))
    default:
      return null
  }
}

/** 中文按「亿 / 万 / 元」，与读者在面板上看到的读法一致。 */
function formatUsdZh(magnitude: number): string {
  if (magnitude >= 100_000_000) return `${trim(magnitude / 100_000_000)} 亿美元`
  if (magnitude >= 10_000) return `${trim(magnitude / 10_000)} 万美元`
  return `${trim(magnitude)} 美元`
}

function formatUsdEn(magnitude: number): string {
  if (magnitude >= 1_000_000_000) return `$${trim(magnitude / 1_000_000_000)}B`
  if (magnitude >= 1_000_000) return `$${trim(magnitude / 1_000_000)}M`
  if (magnitude >= 1_000) return `$${trim(magnitude / 1_000)}K`
  return `$${trim(magnitude)}`
}

/** 整数不拖 `.0`（「成交放大 3 倍」不该写成「3.0 倍」），非整数保留一位。 */
function trim(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** 只接受 1..10 的整数：2.5 位有效数字没有意义，宁可让调用方看见 null。 */
function significantDigitBudget(digits: number): number | null {
  if (!Number.isInteger(digits) || digits < 1 || digits > MAX_SIGNIFICANT_DIGITS) return null
  return digits
}

/**
 * 按有效数字印量：先由「第一位有效数字在哪一位」定小数位数，再统一去掉尾部 0。
 *
 * 不走 `toPrecision`：它会把 0.000422 印成 `0.0004220`、把极小值切成指数形式，
 * 两头都要再补一段处理；这里直接算小数位，输出永远是给人读的小数。
 */
function significant(value: number, digits: number): string {
  if (value === 0) return '0'
  const exponent = Math.floor(Math.log10(value))
  const decimals = Math.min(MAX_FRACTION_DIGITS, Math.max(0, digits - 1 - exponent))
  return trimZeros(value.toFixed(decimals))
}

function trimZeros(text: string): string {
  return text.includes('.') ? text.replace(/0+$/u, '').replace(/\.$/u, '') : text
}
