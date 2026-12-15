/**
 * 这一单记录里两块**形状固定**的字段（用户 2026-12-14：留痕什么都要能判）。
 *
 * 为什么单独一处：`postGenerationWorkflow.ts` 贴在 500 行门禁上，而这两块是纯拼装，
 * 抽出来还能让「形状」只有一处定义——详情、殿、手机读的是同一份。
 *
 * ```
 * judgement：state / source / itemId / reason（四值码） / message（给人看的原话） / fallback / text / material
 * delivery ：state / channel / at /（失败时的 reason）
 * ```
 * 渠道用稳定 key（`phone`），不写「手机已送达」这类给人看的句子——那是状态，不是渠道。
 */
import type { PostGenerationJudgement } from './postGenerationJudgement'

/** 目前唯一的投递渠道（推手机）；以后加渠道只在这里加值。 */
export const DELIVERY_CHANNEL_PHONE = 'phone'

export type DeliveryShape = Readonly<{ state: string; at?: string; reason?: string }>

/** 申猴判读落库形状：原因码恒在（available 时为 null），原话另存 `message`。 */
export function judgementPayloadOf(judgement: PostGenerationJudgement): Readonly<Record<string, unknown>> {
  return {
    state: judgement.state,
    source: judgement.source,
    itemId: judgement.itemId,
    reason: judgement.reason ?? null,
    ...(judgement.message === undefined ? {} : { message: judgement.message }),
    ...(judgement.fallback === undefined ? {} : { fallback: judgement.fallback }),
    text: judgement.text,
    ...(judgement.material === undefined ? {} : { material: judgement.material })
  }
}

/** 投递落库形状：{state, channel, at}；失败原因另存 `reason`。 */
export function deliveryPayloadOf(delivery: DeliveryShape): Readonly<Record<string, unknown>> {
  return {
    state: delivery.state,
    channel: DELIVERY_CHANNEL_PHONE,
    at: delivery.at ?? null,
    ...(delivery.reason === undefined ? {} : { reason: delivery.reason })
  }
}
