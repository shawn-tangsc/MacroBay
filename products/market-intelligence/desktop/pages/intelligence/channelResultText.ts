/**
 * 通道结果那几行字的**唯一一份**（分析结论「发送到频道」与日报「发布频道」共用）。
 *
 * 两处都在回答同一个问题：「这条通道收到没有、发的是什么」。各写一套就会一边说「收到了」、
 * 一边说「已送达」，而多通道方案里这两句是完全不同的断言（收到 ≠ 送达）。
 *
 * `reasons` 的键跟平台 `ChannelPushReason` 走；认不出的码走 `reasonUnknown`，不编一个理由。
 */
export const channelResultWords = Object.freeze({
  'zh-CN': Object.freeze({
    image: '发了海报',
    text: '只发了文字（没有海报）',
    received: '收到了',
    notReceived: '没收到',
    unconfirmed: '已送出去，还没收到回执',
    unknownChannel: '推送通道',
    // 兜底句必须给出可执行动作（用户 2026-12-06：只写「原因还不认识」等于什么都没说）。
    reasonUnknown: '没发出去，原因已记进诊断日志。再点一次；还不行就去「通道」页看一眼绑定',
    reasons: Object.freeze({
      'channel-rejected': '通道没接这次请求',
      'push-backoff': '这条通道刚失败过几次，暂时没有重试',
      'unknown-after-send': '送到一半失去响应，不知道到没到',
      'delivery-no-target-bound': '这条通道没有绑定投递目标',
      'delivery-ambiguous-target': '有多个同名通道，不确定发给哪一条',
      'push-unavailable': '这条通道现在不可用',
      // 日历播报这几种（2026-12-06 排查出来的）以前都属于「原因还不认识」。
      'option-expiry-unreadable': '期权到期那一路这次读不到，没发出去，稍等一分钟再点',
      'closures-unreadable': '休市表这次读不到，没发出去，稍等一分钟再点',
      'calendar-unreadable': '这次读不到日历，稍后再试',
      'push-not-attempted': '提交了，但手机那一跳没排上（可能刚发过同一条），稍等一分钟再点',
      'no-receipt': '没拿到通道回执，不知道到没到，稍后再试',
      'daily-limit-reached': '今天的同类推送已经发满了，明天再来',
      'minimum-gap-active': '刚发过一条同样的，等一分钟再点',
      'unknown-event-type': '这个版本没登记这种推送，更新后再试'
    })
  }),
  'en-US': Object.freeze({
    image: 'sent the poster',
    text: 'sent text only (no poster)',
    received: 'received',
    notReceived: 'did not receive',
    unconfirmed: 'sent, no receipt yet',
    unknownChannel: 'push channel',
    reasonUnknown: 'it did not go out; the reason is in the diagnostics log. Try again, and if it still fails check the channel link',
    reasons: Object.freeze({
      'channel-rejected': 'the channel did not take this request',
      'push-backoff': 'this channel failed recently, so it was not retried',
      'unknown-after-send': 'the connection dropped mid-send, so delivery is unknown',
      'delivery-no-target-bound': 'this channel has no delivery target bound',
      'delivery-ambiguous-target': 'several channels share this name, so the target was ambiguous',
      'push-unavailable': 'this channel is not available right now',
      'option-expiry-unreadable': 'the options-expiry feed could not be read, so nothing was sent; try again in a minute',
      'closures-unreadable': 'the market-closures table could not be read, so nothing was sent; try again in a minute',
      'calendar-unreadable': 'the calendar could not be read this time; try again later',
      'push-not-attempted': 'submitted, but the phone step was not scheduled (possibly just sent); try again in a minute',
      'no-receipt': 'no receipt from the channel, so delivery is unknown; try again later',
      'daily-limit-reached': 'today\'s limit for this kind of push is used up; try tomorrow',
      'minimum-gap-active': 'the same push just went out; wait a minute and try again',
      'unknown-event-type': 'this build does not register this kind of push; update and try again'
    })
  })
} as const)
