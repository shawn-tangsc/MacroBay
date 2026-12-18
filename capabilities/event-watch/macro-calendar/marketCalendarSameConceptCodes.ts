/**
 * **同一概念只留一个码**（用户 / Chief 2026-12-07）。
 *
 * 有几支美国指标的源序列是**未季调**（`*.NONE.*`），而码表、分级表、月格名字位认的是**季调**
 * 标准码（`*.SA.*`）。两支同时进标准表会出两种错，哪一种都比缺一条糟：
 *
 * 1. **读者看到同一次发布两条**（9 月耐用品订单出现两次）；
 * 2. **未季调那支没有名字也没有分级**，页面上漏出来的是一串裸码。
 *
 * 也不能把未季调的数**换码**写进季调那一行：耐用品 2026-09 两边是 1.8% 与 1.9%，个人收入
 * 2026-10 季调那边是空值而这边是 0.7%——换码就是**编值**，是这一条线最硬的红线。
 *
 * 所以判据是：**这些身份不再进标准表**。观测本身不消失，走「未入标准表」那一栏（带原因与值），
 * 读者仍然查得到未季调的数；主体那格留给季调标准行，没有值就是「未提供」（如实表达）。
 *
 * 判据只此一处：观测回放写入前问一次（`marketCalendarStandardBackfill`）；存量行由一次性迁移
 * 停靠后删除。守卫 `marketCalendarNonStandardCodeGuard.test.ts` 按库里实际行数判红。
 */
export type SameConceptSupersededCode = Readonly<{
  /** 不再进标准表的那一支（源给的未季调身份）。 */
  supersededMetricKey: string
  /** 同一概念的标准码（季调那一支）：读者看的是它。 */
  standardMetricKey: string
  /** 为什么两支不能合并——写进「未入标准表」记录，也写进提交说明引用的同一句。 */
  reason: string
}>

export const sameConceptSupersededCodes: readonly SameConceptSupersededCode[] = Object.freeze([
  Object.freeze({
    supersededMetricKey: 'US.DURABLE_GOODS_ORDERS.NONE.MOM',
    standardMetricKey: 'US.DURABLE_GOODS_ORDERS.SA.MOM',
    reason: '未季调 1.8% 与季调 1.9% 是两个口径，合并即编值'
  }),
  Object.freeze({
    supersededMetricKey: 'US.PERSONAL_INCOME.NONE.MOM',
    standardMetricKey: 'US.PERSONAL_INCOME.SA.MOM',
    reason: '未季调有值（0.7%）、季调那期是空值；合并会把「源没给」写成「源给了 0.7%」'
  })
])

/** 这一支还要不要进标准表：不再进时返回它对应的标准码（**只用于解释，不用来换码**）。 */
export function supersededStandardCodeOf(metricKey: string): string | undefined {
  return sameConceptSupersededCodes.find((row) => row.supersededMetricKey === metricKey)?.standardMetricKey
}
