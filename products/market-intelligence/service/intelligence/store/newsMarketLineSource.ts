import { newsWorkLogTextOf } from '../../../contracts/newsWorkLogContent'
import type { NewsMaterials } from './newsMaterialStore'

/**
 * 「影响哪些市场」这一段的**唯一来源**（Chief 2026-12-13 派）。
 *
 * 这一句读者在殿行与详情结论头看到的是同一句，但库里有两处可读：
 * 1. **这次运行自己的判读记录**（`newsInterpretation.what.whyRelated`，模型写的「影响落在哪」那句）；
 * 2. **素材表**里的 `market` 行（判读侧写入、深评取素材用的那一份；来自同一个字段，是 payload 缺件时的回落）。
 * 3. 老口径：判定读口自带的 `markets`（`news_sentiment` 至今没有这一列，所以现实中恒缺）。
 *
 * 为什么不各处各拼一遍：殿行写点只有分析库句柄（读得出 ①），详情投影还能拿到素材表（读得出 ②），
 * 两边若各写一套回落顺序，同一条新闻在殿上与抽屉里迟早会出现两句不同的「影响哪些市场」。
 *
 * 硬规矩：**空串当缺失**——模型写了空串等于没答，不拿它占位；三处全缺就返回 `undefined`
 * （调用方据此整段不写，不写「未知市场」这种话）。
 */
export function newsMarketLinesOf(input: Readonly<{
  /** ① 判读记录里的原句（`what.whyRelated`）。 */
  interpretationMarket?: string | undefined
  /** ② 素材表的 `market` 行（判读侧写入）。 */
  materials?: NewsMaterials | undefined
  /** ③ 老口径：判定读口的 `markets`。 */
  judgementMarkets?: readonly string[] | undefined
}>): readonly string[] | undefined {
  const interpretationMarket = newsWorkLogTextOf(input.interpretationMarket)
  if (interpretationMarket !== undefined) return [interpretationMarket]
  const materialMarket = newsWorkLogTextOf(input.materials?.text.market)
  if (materialMarket !== undefined) return [materialMarket]
  const markets = (input.judgementMarkets ?? [])
    .map(value => newsWorkLogTextOf(value))
    .filter((value): value is string => value !== undefined)
  return markets.length === 0 ? undefined : markets
}
