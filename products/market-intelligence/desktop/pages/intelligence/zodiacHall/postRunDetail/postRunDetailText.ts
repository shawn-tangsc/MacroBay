import type { PostRunPhoneState, PostRunSendState } from './PostRunByline'

/**
 * 详情抽屉**正文区头一行**的文案键（2026-12-12）：句子的真身在
 * `desktop/shared/i18n/text/pages/workLog.ts` 的 `hall.postRun`，这里只是「键 → 用途」的映射。
 *
 * 为什么不新开一张页面表：这张表已经注册在 `productText` 里，另开一张就要动共享的注册文件；
 * 同一屏的句子放在同一棵键下，读者看词表时也不用跳文件。
 */
const BASE = 'pages.intelligence.portal.dashboard.workLog.hall.postRun'

export const POST_RUN_TEXT = Object.freeze({
  /** 头像行的读屏名与复制按钮的可访问名。 */
  copy: `${BASE}.copy`,
  copied: `${BASE}.copied`,
  copyFailed: `${BASE}.copyFailed`,
  /** 「已发送」这颗**动作钮**的文案：它不是状态药丸（状态词在下面的状态条里）。 */
  send: Object.freeze<Record<'sent' | 'pending' | 'unconfirmed', string>>({
    sent: `${BASE}.send.sent`,
    pending: `${BASE}.send.pending`,
    unconfirmed: `${BASE}.send.unconfirmed`
  }),
  sendHint: Object.freeze({
    nochannel: `${BASE}.sendHint.nochannel`,
    notyet: `${BASE}.sendHint.notyet`
  }),
  delivery: Object.freeze({
    title: `${BASE}.delivery.title`,
    channel: `${BASE}.delivery.channel`,
    at: `${BASE}.delivery.at`,
    phone: `${BASE}.delivery.phone`,
    result: `${BASE}.delivery.result`,
    retry: `${BASE}.delivery.retry`
  }),
  phone: Object.freeze<Record<PostRunPhoneState, string>>({
    ok: `${BASE}.phone.ok`,
    unconfirmed: `${BASE}.phone.unconfirmed`,
    none: `${BASE}.phone.none`
  }),
  unrecorded: `${BASE}.unrecorded`,
  /** 「未记录」悬停那一句：库里没有这个字段（不是这单没记）。 */
  unrecordedWhy: `${BASE}.unrecordedWhy`
})

/** 投递结果 → 读者看到的那三个词：已发送 / 未发送 / 结果不明。 */
export function sendActionKey(send: PostRunSendState): string {
  if (send === 'sent') return POST_RUN_TEXT.send.sent
  if (send === 'unconfirmed') return POST_RUN_TEXT.send.unconfirmed
  return POST_RUN_TEXT.send.pending
}
