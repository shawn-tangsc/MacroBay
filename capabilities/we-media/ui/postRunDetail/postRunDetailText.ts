import type { PhoneState, SendState } from './postRunDetailModel'

/**
 * 发稿详情抽屉的**文案键**（2026-12-12）：句子的真身在
 * `desktop/shared/i18n/text/pages/workLog.ts` 的 `hall.postRun`，这里只是「键 → 用途」的映射。
 *
 * 规矩（用户 2026-12-12）：除帖子正文与记录原文外，抽屉里不许出现成句文字——
 * 每个字段只是「标签：值」，解释压成标签后缀＋悬停。
 */
const BASE = 'pages.intelligence.portal.dashboard.workLog.hall.postRun'

export const POST_RUN_TEXT = Object.freeze({
  title: `${BASE}.title`,
  no: `${BASE}.no`,
  statusPhone: `${BASE}.statusPhone`,
  outcome: Object.freeze<Record<'ok' | 'fail' | 'run' | 'partial' | 'refused', string>>({
    ok: `${BASE}.outcome.ok`,
    fail: `${BASE}.outcome.fail`,
    run: `${BASE}.outcome.run`,
    partial: `${BASE}.outcome.partial`,
    /** 判「不能出」＝本次不写（不是成稿成功，也不是失败）：2026-12-14 界面设计不签意见 ③。 */
    refused: `${BASE}.outcome.refused`
  }),
  send: Object.freeze<Record<SendState, string>>({
    sent: `${BASE}.send.sent`,
    failed: `${BASE}.send.failed`,
    unconfirmed: `${BASE}.send.unconfirmed`,
    nochannel: `${BASE}.send.nochannel`,
    none: `${BASE}.send.none`
  }),
  /** 「已发送」那颗**动作钮**的三种词：它不是状态药丸（状态词在下面的状态条里）。 */
  action: Object.freeze({
    /** 标题行最右的「发布」：动作未接，先禁用并说明原因（2026-12-12 用户）。 */
    publish: `${BASE}.action.publish`,
    publishHint: `${BASE}.action.publishHint`,
    copy: `${BASE}.action.copy`,
    copied: `${BASE}.action.copied`,
    copyFailed: `${BASE}.action.copyFailed`,
    sent: `${BASE}.action.sent`,
    pending: `${BASE}.action.pending`,
    unconfirmed: `${BASE}.action.unconfirmed`,
    sendHint: Object.freeze({ nochannel: `${BASE}.action.sendHint.nochannel`, notyet: `${BASE}.action.sendHint.notyet` }),
    delivery: Object.freeze({
      title: `${BASE}.action.delivery.title`,
      channel: `${BASE}.action.delivery.channel`,
      at: `${BASE}.action.delivery.at`,
      phone: `${BASE}.action.delivery.phone`,
      result: `${BASE}.action.delivery.result`,
      retry: `${BASE}.action.delivery.retry`
    })
  }),
  phone: Object.freeze<Record<PhoneState, string>>({
    ok: `${BASE}.phone.ok`,
    unconfirmed: `${BASE}.phone.unconfirmed`,
    none: `${BASE}.phone.none`
  }),
  /**
   * 手机投递失败那一段的限定词（「手机 未送达」）：发稿单没有这一种状态，
   * 所以它不进 `phone` 那张按 `PhoneState` 约束的表，单独一枚键（界面设计 2026-12-13 定）。
   */
  phoneNotDelivered: `${BASE}.phone.notDelivered`,
  /** 状态条以外的用量单位（「141 秒」），可见文案零字面量（质规 2026-11-13）。 */
  unit: Object.freeze({ seconds: `${BASE}.unit.seconds` }),
  /** 手机推送词表（已推送／没推到／没回执／无通道／未推送／已发）：与「稿成不成」是两条轴。 */
  deliverState: Object.freeze({
    sent: `${BASE}.deliverState.sent`,
    failed: `${BASE}.deliverState.failed`,
    unconfirmed: `${BASE}.deliverState.unconfirmed`,
    nochannel: `${BASE}.deliverState.nochannel`,
    none: `${BASE}.deliverState.none`,
    confirmed: `${BASE}.deliverState.confirmed`
  }),
  timelineEmpty: `${BASE}.timelineEmpty`,
  /** 整单一条记录都没有时，内容区只说这一句（2026-12-12 用户）。 */
  notReported: `${BASE}.notReported`,
  /** 分组里没有记录时展开可见的那一行（2026-12-12 用户）。 */
  emptyGroup: `${BASE}.emptyGroup`,
  /** 叙事版 v2 的段落标题（用户 2026-12-12 点头）。没有数据的段整段不出现。 */
  /** 过程行「交过 N 次」（只在 >1 时出现）。 */
  stepTimes: `${BASE}.stepTimes`,
  narrative: Object.freeze({
    judgment: `${BASE}.narrative.judgment`,
    why: `${BASE}.narrative.why`,
    transmit: `${BASE}.narrative.transmit`,
    wrong: `${BASE}.narrative.wrong`,
    money: `${BASE}.narrative.money`,
    post: `${BASE}.narrative.post`,
    process: `${BASE}.narrative.process`
  }),
  /** 两源打架时的行末附注：账为准（2026-12-12 界面设计定）。 */
  conflict: `${BASE}.conflict`,
  /** 角色名认不出真名时的中立名（写手占位／裸键一律落这里，§12.5）。 */
  actorUnknown: `${BASE}.actorUnknown`,
  unrecorded: `${BASE}.unrecorded`,
  unrecordedWhy: Object.freeze({ field: `${BASE}.unrecordedWhy.field`, run: `${BASE}.unrecordedWhy.run`, fieldShort: `${BASE}.unrecordedWhy.fieldShort` }),
  group: Object.freeze({
    prep: `${BASE}.group.prep`,
    products: `${BASE}.group.products`,
    collab: `${BASE}.group.collab`,
    deliver: `${BASE}.group.deliver`,
    fail: `${BASE}.group.fail`,
    /** 生成帖子详情的八块（2026-12-14 界面设计定稿规格 §1／§5）。 */
    judgement: `${BASE}.group.judgement`,
    material: `${BASE}.group.material`,
    outline: `${BASE}.group.outline`,
    review: `${BASE}.group.review`,
    /** ⑧ 回执：放在 ⑦ 审稿之后、发布之前（架构师 §2「⑧ 回执」）。 */
    receipt: `${BASE}.group.receipt`,
    /** 三棒 schema 5 的初判 brief 组。 */
    brief: `${BASE}.group.brief`
  }),
  /** §9.60 初判 brief 五行（四组）。 */
  brief: Object.freeze({
    thesis: `${BASE}.brief.thesis`,
    evidence: `${BASE}.brief.evidence`,
    reader: `${BASE}.brief.reader`,
    allow: `${BASE}.brief.allow`,
    forbid: `${BASE}.brief.forbid`
  }),
  /**
   * 回执六项标签。**键名是 ASCII**（`hook`/`call`/…）：i18n 键最终要能当 aria 键用，
   * 中文键名过不了 `productTextKey.test.ts` 那条守卫。契约里那六个中文项名（`payload.receipt`
   * 的 key）由下面的 `RECEIPT_ITEMS` 对接，**不是**改成两套名字。
   */
  receipt: Object.freeze({
    hook: `${BASE}.receipt.hook`,
    call: `${BASE}.receipt.call`,
    evidence: `${BASE}.receipt.evidence`,
    counterEvidence: `${BASE}.receipt.counterEvidence`,
    invalidation: `${BASE}.receipt.invalidation`,
    identity: `${BASE}.receipt.identity`
  }),

  /**
   * 回执六项：**顺序固定**，`item` 是契约里的中文项名（`payload.receipt` 的键），
   * `labelKey` 是上面那组 ASCII 文案键。一处定义，列表与详情都读它。
   */
  /** ③ 判断：初判＋申猴判读两小节。 */
  judgement: Object.freeze({
    initial: `${BASE}.judgement.initial`,
    reader: `${BASE}.judgement.reader`,
    can: `${BASE}.judgement.can`,
    cannot: `${BASE}.judgement.cannot`,
    aspects: `${BASE}.judgement.aspects`,
    style: `${BASE}.judgement.style`,
    /** 体裁只有一种（2026-12-14）：观点评论。 */
    form: Object.freeze({ opinionComment: `${BASE}.judgement.form.opinionComment` }),
    styleDefaulted: `${BASE}.judgement.styleDefaulted`,
    styleDefaultedNote: `${BASE}.judgement.styleDefaultedNote`,
    writer: `${BASE}.judgement.writer`,
    unavailable: `${BASE}.judgement.unavailable`,
    fallback: `${BASE}.judgement.fallback`
  }),
  /** ④ 素材：标题／来源与链接／发布时间（明细走苍鳞那一棒原文，不拆）。 */
  material: Object.freeze({
    title: `${BASE}.material.title`,
    source: `${BASE}.material.source`,
    publishedAt: `${BASE}.material.publishedAt`,
    fact: `${BASE}.material.fact`,
    quotes: `${BASE}.material.quotes`,
    readings: `${BASE}.material.readings`,
    conduction: `${BASE}.material.conduction`,
    invalidation: `${BASE}.material.invalidation`
  }),
  /** ⑦ 审稿：三次审各一行。 */
  reviewStage: Object.freeze({
    card: `${BASE}.review.stage.card`,
    draft: `${BASE}.review.stage.draft`,
    title: `${BASE}.review.stage.title`,
    final: `${BASE}.review.stage.final`
  }),
  review: Object.freeze({
    verdict: `${BASE}.review.verdict`,
    reason: `${BASE}.review.reason`,
    rounds: `${BASE}.review.rounds`
  }),
  prep: Object.freeze({
    material: `${BASE}.prep.material`,
    question: `${BASE}.prep.question`,
    audience: `${BASE}.prep.audience`,
    conduction: `${BASE}.prep.conduction`,
    readings: `${BASE}.prep.readings`,
    money: `${BASE}.prep.money`,
    layout: `${BASE}.prep.layout`,
    candidates: `${BASE}.prep.candidates`,
    brief: `${BASE}.prep.brief`,
    args: `${BASE}.prep.args`,
    mood: `${BASE}.prep.mood`,
    identity: `${BASE}.prep.identity`,
    outline: `${BASE}.prep.outline`,
    /** 动笔前三样分析（2026-12-15 用户「开工吧」）：随开工卡落库、详情「开工前」可见。 */
    pain: `${BASE}.prep.pain`,
    itch: `${BASE}.prep.itch`,
    payoff: `${BASE}.prep.payoff`
  }),
  outline: Object.freeze({
    judgment: `${BASE}.outline.judgment`,
    data: `${BASE}.outline.data`,
    conversion: `${BASE}.outline.conversion`,
    action: `${BASE}.outline.action`,
    cost: `${BASE}.outline.cost`,
    sentiment: `${BASE}.outline.sentiment`,
    segmentNo: `${BASE}.outline.segmentNo`,
    beat: `${BASE}.outline.beat`,
    five: `${BASE}.outline.five`,
    beatPointers: `${BASE}.outline.beatPointers`,
    segment: Object.freeze({
      title: `${BASE}.outline.segment.title`,
      fact: `${BASE}.outline.segment.fact`,
      angle: `${BASE}.outline.segment.angle`,
      outlook: `${BASE}.outline.segment.outlook`,
      hook: `${BASE}.outline.segment.hook`
    })
  }),
  products: Object.freeze({
    review: `${BASE}.products.review`,
    reviewRound: `${BASE}.products.reviewRound`,
    passed: `${BASE}.products.passed`,
    rejected: `${BASE}.products.rejected`,
    quotes: `${BASE}.products.quotes`,
    /** 审稿第几轮（「第 {n} 轮」）：生成帖子详情三次审各一行都带它。 */
    roundN: `${BASE}.products.roundN`
  }),
  collab: Object.freeze({ group: `${BASE}.collab.group`, members: `${BASE}.collab.members`, handover: `${BASE}.collab.handover` }),
  deliver: Object.freeze({
    channel: `${BASE}.deliver.channel`,
    phoneChannel: `${BASE}.deliver.phoneChannel`,
    /** 投递渠道的稳定 key `phone` 翻成人话（2026-12-14 契约改形状）。 */
    channelPhone: `${BASE}.deliver.channelPhone`,
    at: `${BASE}.deliver.at`,
    idem: `${BASE}.deliver.idem`,
    retry: `${BASE}.deliver.retry`,
    messageId: `${BASE}.deliver.messageId`,
    elapsed: `${BASE}.deliver.elapsed`
  }),
  fail: Object.freeze({
    code: `${BASE}.fail.code`,
    group: `${BASE}.fail.group`,
    step: `${BASE}.fail.step`,
    last: `${BASE}.fail.last`,
    /** 步骤码认不出（`preparing` 这类）时的中性名，原码不上屏。 */
    stepUnknown: `${BASE}.fail.stepUnknown`
  })
})

/**
 * 回执六项的顺序与两套名字（契约中文项名 ↔ ASCII 文案键）。**只此一份**：
 * 契约（`payload.receipt`）仍用中文项名，界面标签走 ASCII 键——两套名字必须在一张表里对齐，
 * 否则改名时一定会漏掉一半读者。
 */
export const RECEIPT_ITEMS = Object.freeze([
  Object.freeze({ item: '爆点', labelKey: POST_RUN_TEXT.receipt.hook }),
  Object.freeze({ item: '判断', labelKey: POST_RUN_TEXT.receipt.call }),
  Object.freeze({ item: '依据', labelKey: POST_RUN_TEXT.receipt.evidence }),
  Object.freeze({ item: '反证', labelKey: POST_RUN_TEXT.receipt.counterEvidence }),
  Object.freeze({ item: '失效条件', labelKey: POST_RUN_TEXT.receipt.invalidation }),
  Object.freeze({ item: '身份', labelKey: POST_RUN_TEXT.receipt.identity })
] as const)

/** 投递结果 → 动作钮那三个词：已发送 / 未发送 / 结果不明。 */
export function sendActionKey(send: SendState): string {
  if (send === 'sent') return POST_RUN_TEXT.action.sent
  if (send === 'unconfirmed') return POST_RUN_TEXT.action.unconfirmed
  return POST_RUN_TEXT.action.pending
}
