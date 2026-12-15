import type { EditionPosterRow } from '@platform/notifications/contracts/notificationContracts'
import type { DailyBriefingDocument, DailyBriefingLocale } from '../../../contracts/dailyBriefing'
import { briefingFailedNotice, briefingTimeLabel, notifyDailyBriefing, type DailyBriefingNoticeSubmit } from './dailyBriefingNotifier'
import type { DailyBriefingAttemptJournal } from './dailyBriefingAttemptJournal'
import type { DailyBriefingPeriodRunJournal } from './dailyBriefingPeriodRunJournal'
import type { DailyBriefingGenerationRecorder } from './dailyBriefingGenerationTrace'
import { withGenerationTrace } from './dailyBriefingStoredAttempt'
import { cutoffDate } from './dailyBriefingGenerationGuards'
import { assertNoSerializedValueObjects } from './briefingDisplayValue'
import type { DailyBriefingStore } from './dailyBriefingService'
import type { BriefingPosterProducer } from './briefingPosterProducer'
import type { DailyBriefingTodayFailureCode, DailyBriefingTodayResult } from './dailyBriefingService'

/**
 * 一跑结束之后的两件事：**落库并发布**，或者**什么都不发布但如实记账**。
 *
 * 抽出来有两个原因，都是被实测逼出来的：
 * 1. 服务文件已经顶到体积基线，这一段是它最独立的一块（只碰 store/attempt/run/通知）；
 * 2. 「发布」和「记成功」必须同时发生、也必须同时不发生——用户 2026-11-06 报的那次，
 *    页面说失败、库里记成功、正文却是空模板，就是因为这两件事各写了一遍。
 */
export async function publishDailyBriefingEdition(input: Readonly<{
  document: DailyBriefingDocument
  store: Pick<DailyBriefingStore, 'publishEdition' | 'put' | 'prune'> & Partial<Pick<DailyBriefingStore, 'finishAttempt'>>
  attempts: Pick<DailyBriefingAttemptJournal, 'build' | 'settle'>
  run: Pick<DailyBriefingPeriodRunJournal, 'settle'>
  recorder: Pick<DailyBriefingGenerationRecorder, 'begin' | 'end' | 'complete'>
  now: () => string
  noticeSubmit?: DailyBriefingNoticeSubmit
  /**
   * 出图：**落版次之后、提交通知之前**跑一次，有界（≤15s，超时由它自己收尾）。
   * 失败/超时都不带 hash 提交——图挂了照建记录、照发正文（裁决 A 在提交时的那一半）。
   */
  renderPoster?: BriefingPosterProducer['render']
  date: string
  periodId: string
  locale: DailyBriefingLocale
  /** A manual run records the completion notice without delivering it: the reader asked for a run, not a push. */
  deliver: boolean
}>): Promise<DailyBriefingTodayResult> {
  const { document, store, attempts, run, recorder, date, periodId, locale } = input
  recorder.begin('store')
  recorder.end('store', 'success')
  const traced = withGenerationTrace(document, recorder.complete(document.provenance.editorialFailure ? 'failed' : 'success'))
  try {
    const edition = {
      date,
      periodId,
      locale,
      generatedAt: traced.edition.generatedAt,
      windowStart: traced.edition.windowStart,
      windowEnd: traced.edition.windowEnd,
      document: traced
    }
    // 有 editorialFailure 的版次是"数据在、解读没出来"：版次照发，但这次尝试**记失败**并带上原因。
    // 否则库里就是"发了、还记了成功"，与页面上那句说明互相打架（用户 2026-11-06 指出的那件事）。
    const editorialFailure = traced.provenance.editorialFailure
    const recordedFailure = editorialFailure !== undefined && editorialFailure !== 'editorial-disabled' ? editorialFailure : undefined
    const settled = attempts.build(recordedFailure ? 'failed' : 'succeeded', traced.provenance.generationTrace?.finishedAt ?? input.now(), {
      ...(recordedFailure ? { failureCode: recordedFailure } : {}),
      // 失败照旧带阶段表；成功版次只有**走了 DSH** 时才带（用户 2026-12-06：成功那期也要能追到是哪个
      // run，否则只能翻会话）。没有 dsh 的成功记录形状不变。
      ...(traced.provenance.generationTrace && (recordedFailure || traced.provenance.generationTrace.dsh !== undefined)
        ? { trace: traced.provenance.generationTrace }
        : {})
    })
    // The edition row and the attempt that wrote it are one write: a reader never sees one without
    // the other.
    if (store.publishEdition) {
      // 落库前的出口断言（2026-11-18 事故）：展示字段里出现 `{"displayValue":…}` 这段串就拒绝发布，
      // 宁可这一跑记失败，也不许读者在正文里看到 JSON。
      assertNoSerializedValueObjects(traced)
      await store.publishEdition(edition, settled)
    } else {
      assertNoSerializedValueObjects(traced)
      await store.put(edition)
      if (settled) await store.finishAttempt?.(settled).catch(() => undefined)
    }
    await run.settle('published', 1)
  } catch {
    // Returning the document here would report a stored edition that does not exist; the next read
    // would fall back to a different generation, so surface the write failure instead.
    recorder.end('store', 'failed', { failureCode: 'store-failed' })
    // 失败也要带阶段表、也要把这一跑记成失败（以前走到同一个 `fail()` 出口，现在拆开了不能丢）。
    const failedTrace = recorder.complete('failed')
    await attempts.settle('failed', failedTrace.finishedAt ?? input.now(), { failureCode: 'store-failed', trace: failedTrace })
    await run.settle('failed', 0)
    await notifyDailyBriefing(input.noticeSubmit, {
      kind: 'failed', variant: 'not-generated', date, periodId
    }, input.now())
    return {
      state: 'unavailable',
      failureCode: 'store-failed' as DailyBriefingTodayFailureCode,
      generationTrace: failedTrace
    }
  }
  await store.prune(cutoffDate(date)).catch(() => undefined)
  // 出图在提交之前：这一刻还没有 hash 的话，记录就永远带不上，海报等于永远发不出去（有界串行）。
  // 它失败或超时只少一张图，不改变这一版的成败，也不挡下面那条通知。
  const poster = input.renderPoster === undefined
    ? undefined
    : await input.renderPoster({ date, periodId, locale, editionGeneratedAt: traced.edition.generatedAt }).catch(() => undefined)
  // 这一版海报表里的那一行，推送那一刻就冻结到通知记录上（#46）：详情页只读记录，不按 editionId
  // 回查——回查在同一期重生成后会猜错行，保留期删行后还会把「失败过」读成「没有图」。
  // 三种结果分开写：成了带 hash；失败/超时带原因码；`null` ＝ 查过、表里没有这一行。
  // 出图这一路没装（`renderPoster === undefined`）或它自己抛了：不写＝不知道，别编成「没有」。
  const posterRow: EditionPosterRow | null | undefined = poster === undefined
    ? undefined
    : poster.ok
      ? { status: 'ready', contentHash: poster.contentHash, failureCode: null }
      : { status: poster.status, contentHash: null, failureCode: poster.code }
  await notifyDailyBriefing(input.noticeSubmit, {
    kind: 'ready', date, periodId, editionId: `${date}:${locale}:${periodId}`, locale, deliver: input.deliver,
    ...(poster?.ok === true ? { editionPoster: { contentHash: poster.contentHash } } : {}),
    ...(posterRow === undefined ? {} : { editionPosterRow: posterRow }),
    timeLabel: briefingTimeLabel(traced.edition.windowEnd, traced.edition.timeZone),
    // 导读：手动「推送到手机」那条早就带上了，自动发布这条以前漏了——手机上就只剩标题，没有内容。
    // 两条路径共用同一个字段、同一个拼句函数。
    ...(traced.lede?.text ? { lede: traced.lede.text } : {}),
    // 页头那句「今天开不开市」同出一源：手动推送与自动发布共用 `document.session`，
    // 普通日子字段缺席，两处的正文都不多一段。
    ...(traced.session === undefined ? {} : { session: traced.session })
  }, input.now())
  return { state: 'available', document: traced }
}

/**
 * 写作没出来：**一行都不落库**，并把这一跑记成失败（用户 2026-11-06 拍板）。
 *
 * 以前这里发的是事实层模板版：页面能打开、却没有任何解读，而库里记的是成功。现在失败就是失败，
 * 原因码原样回给页面，右列与失败面板据此说清是超时、输出不合规还是模型不可用。
 */
/**
 * 模型类失败：读者这一天本该有日报，问题既不在数据也不在这份报纸。
 *
 * 与「输出质量失败」分开（后者是稿子不能给读者，仍按 2026-11-06 的决定不发）。这一类照发事实层
 * 版次，原因留在 provenance；`publishDailyBriefingEdition` 会把它记成一次失败，不是"悄悄发一份
 * 看起来完整的模板版"。
 */
export const modelFailureCodes: readonly string[] = Object.freeze([
  'model-unavailable',
  'model-not-ready',
  'provider-disabled',
  'missing-api-key',
  'rate-limited',
  'provider-error',
  'editorial-timeout'
])

/**
 * 写作没出来之后：按原因决定发还是不发（r17 `A1` + 2026-11-06 的顾虑一起满足）。
 *
 * 模型类原因 → 发（数据是读者的，缺的只是解读）；输出质量原因 → 不发，返回失败、留失败行。
 */
export async function settleEditorialEdition(input: Readonly<{
  document: DailyBriefingDocument
  store: Pick<DailyBriefingStore, 'publishEdition' | 'put' | 'prune'> & Partial<Pick<DailyBriefingStore, 'finishAttempt'>>
  attempts: Pick<DailyBriefingAttemptJournal, 'build' | 'settle'>
  run: Pick<DailyBriefingPeriodRunJournal, 'settle'>
  recorder: Pick<DailyBriefingGenerationRecorder, 'begin' | 'end' | 'complete'>
  now: () => string
  noticeSubmit?: DailyBriefingNoticeSubmit
  renderPoster?: BriefingPosterProducer['render']
  date: string
  periodId: string
  locale: DailyBriefingLocale
  asOf: string
  timeZone: string
  force: boolean
}>): Promise<DailyBriefingTodayResult> {
  const failure = input.document.provenance.editorialFailure
  if (failure !== undefined && failure !== 'editorial-disabled' && !modelFailureCodes.includes(failure)) {
    return abandonDailyBriefingEditorial({
      failureCode: failure, attempts: input.attempts, run: input.run, recorder: input.recorder, now: input.now,
      locale: input.locale, asOf: input.asOf, timeZone: input.timeZone,
      ...(input.noticeSubmit ? { noticeSubmit: input.noticeSubmit } : {}),
      date: input.date, periodId: input.periodId
    })
  }
  // 数据版是「这一期已被标记为失败、但数据照发」：它照常落库，**不许**再推一条「完成」到
  // 任何表面——那等于把失败画成成功。仍然写一条记录（deliver: false），供手动「推送到手机」
  // 核对是哪一版，但记录本身不投递。读者自己关掉 AI 编辑（editorial-disabled）不是失败，
  // 完成提醒照旧。
  const deliversCompletion = !input.force && (failure === undefined || failure === 'editorial-disabled')
  return publishDailyBriefingEdition({
    document: input.document, store: input.store, attempts: input.attempts, run: input.run, recorder: input.recorder, now: input.now,
    ...(input.noticeSubmit ? { noticeSubmit: input.noticeSubmit } : {}),
    ...(input.renderPoster ? { renderPoster: input.renderPoster } : {}),
    date: input.date, periodId: input.periodId, locale: input.locale, deliver: deliversCompletion
  })
}

export async function abandonDailyBriefingEditorial(input: Readonly<{
  failureCode: string
  attempts: Pick<DailyBriefingAttemptJournal, 'settle'>
  run: Pick<DailyBriefingPeriodRunJournal, 'settle'>
  recorder: Pick<DailyBriefingGenerationRecorder, 'complete'>
  now: () => string
  noticeSubmit?: DailyBriefingNoticeSubmit
  date: string
  periodId: string
  locale?: DailyBriefingLocale
  /** 这一期的名义截止与它自己的时区：失败时也要点名到"哪一期"。 */
  asOf?: string
  timeZone?: string
}>): Promise<DailyBriefingTodayResult> {
  const trace = input.recorder.complete('failed')
  await input.attempts.settle('failed', trace.finishedAt ?? input.now(), { failureCode: input.failureCode, trace })
  await input.run.settle('failed', 0)
  await notifyDailyBriefing(input.noticeSubmit, briefingFailedNotice({
    variant: 'editorial-missing', date: input.date, periodId: input.periodId,
    locale: input.locale ?? 'zh-CN',
    asOf: input.asOf ?? input.now(), timeZone: input.timeZone ?? 'UTC'
  }), input.now())
  return {
    state: 'unavailable',
    failureCode: input.failureCode as DailyBriefingTodayFailureCode,
    generationTrace: trace
  }
}
