import { configureBriefingPosterRead } from '@platform/channels/briefingPosterReadRegistry'

import type { DailyBriefingStore } from './dailyBriefingServiceContracts'
import type { DailyBriefingStore as _Store, DailyBriefingStoredEdition } from './dailyBriefingServiceContracts'
import { BRIEFING_POSTER_WINDOW_ENTRY_ID, BRIEFING_PRODUCT_ID } from '../contracts/briefingIdentity'
import type { BriefingPosterWorkLogWrites } from './briefingPorts'
import { briefingWorkLogContent } from './briefingWorkLogContent'
import type { DailyBriefingLocale } from '../contracts/dailyBriefingLocale'
import type { OffscreenCaptureOutcome } from '@platform/desktop/main/window/offscreenCaptureWindow'
import { createDailyBriefingSqliteStore } from './dailyBriefingStore'
import { createBriefingPosterFiles } from './briefingPosterFiles'
import { createBriefingPosterProducer, type BriefingPosterProducer } from './briefingPosterProducer'
import { createBriefingPosterSource, toBriefingPosterRead } from './briefingPosterSource'

/**
 * 简报海报这一整套的装配**一处**：文件目录、海报表（与版次同一个数据库句柄）、
 * 通道侧只读取图入口的注册、以及出图生产者。
 *
 * 为什么收成一个入口：这不是「顺手接线」——少注册一处，链路就静默退回只发正文，而且不报错；
 * 分开写在装配根里，下一个人改一半也不会立刻红。这里返回 `renderPoster` 给发布路径，
 * 同时把取图入口注册好（未注入截图能力时**不注册**：没有生产者就不该有读图口）。
 */
export function createBriefingPosterRuntime(input: Readonly<{
  databasePath: string
  posterDirectory: string
  capture?: (target: Readonly<{
    product: string
    entry: string
    params: Readonly<Record<string, string>>
    selector: string
  }>) => Promise<OffscreenCaptureOutcome>
  productId?: string
  entryId?: string
  /** 十二生肖殿 W4：一版日报落库之后叫一次（跨库，事后补记）。 */
  onEditionSaved?: (edition: DailyBriefingStoredEdition) => void
}>): Readonly<{ store: DailyBriefingStore; renderPoster?: BriefingPosterProducer['render'] }> {
  const posterFiles = createBriefingPosterFiles({ directory: input.posterDirectory })
  const store = createDailyBriefingSqliteStore(input.databasePath, { posterFiles, ...(input.onEditionSaved === undefined ? {} : { onEditionSaved: input.onEditionSaved }) })
  const posters = store.posters
  if (posters === undefined) return { store }

  // 取图口与生产者成对出现：没有生产者却注册了读图口，等于承诺一张永远不会存在的图。
  if (input.capture === undefined) return { store }

  const capture = input.capture
  const product = input.productId ?? BRIEFING_PRODUCT_ID
  const entry = input.entryId ?? BRIEFING_POSTER_WINDOW_ENTRY_ID
  const renderPoster = createBriefingPosterProducer({
    capture: (target) => capture({
      product,
      entry,
      params: { date: target.date, periodId: target.periodId, locale: target.locale as DailyBriefingLocale },
      selector: '.mi-brief-poster'
    }),
    files: posterFiles,
    store: posters
  }).render

  configureBriefingPosterRead(toBriefingPosterRead(createBriefingPosterSource({ store: posters, files: posterFiles })))
  return { store, renderPoster }
}

/**
 * 十二生肖殿 W4：把「一版日报真的落库了」接成殿上一行。
 *
 * 为什么包一层而不是让调用方自己接：日报库是**另一个 sqlite 文件**，跨库没有共享事务；
 * 所以只能事后补（Chief 2026-12-09 裁：不跨库、不搬库）。这里顺序写死——先建运行时，
 * 再补启动对账；`onEditionSaved` 在 `put` 成功之后才叫，日志写失败由写点自己吞掉，
 * **绝不让日报失败**。
 */
/** 补记窗口：最近 3 天、两语各一条（扫到边界会留具名日志，见 `backfillBusinessRows`）。 */
const BRIEFING_BACKFILL_DAYS = 3

export function createBriefingPosterRuntimeWithWorkLog(input: Readonly<{
  databasePath: string
  posterDirectory: string
  capture?: Parameters<typeof createBriefingPosterRuntime>[0]['capture']
  productId?: string
  entryId?: string
  workLogWrites: BriefingPosterWorkLogWrites
}>): Readonly<{ store: _Store; renderPoster?: BriefingPosterProducer['render'] }> {
  const { workLogWrites, ...runtimeInput } = input
  const runtime = createBriefingPosterRuntime({
    ...runtimeInput,
    onEditionSaved: (edition: DailyBriefingStoredEdition) => {
      workLogWrites.briefingSaved({
        key: `${edition.date}:${edition.periodId ?? 'single'}:${edition.locale}`,
        occurredAt: edition.generatedAt,
        // 殿上那行的对象与摘要：从**这一版文档**算出来（不手写、不复制正文）。
        content: briefingWorkLogContent(edition.document)
      })
    }
  })
  // 启动对账：最近三天已经写进日报库、殿上还缺的补一次（幂等，重复启动不重复写）。
  void (async () => {
    try {
      const now = Date.now()
      const from = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
      const to = new Date(now).toISOString().slice(0, 10)
      const editions = [
        ...(await runtime.store.list(from, to, 'zh-CN')),
        ...(await runtime.store.list(from, to, 'en-US'))
      ]
      // 窗口是显式参数（3 天 × 两语），扫到边界会留 MI_WORK_LOG_BACKFILL_WINDOW_REACHED。
      workLogWrites.backfillBusinessRows('briefing', editions.map((row) => ({
        key: `${row.date}:${row.periodId ?? 'single'}:${row.locale}`,
        occurredAt: row.generatedAt,
        // 补记也要带内容：否则补出来的还是「只有打卡」，殿上那格永远空白。
        content: briefingWorkLogContent(row.document)
      })), { limit: BRIEFING_BACKFILL_DAYS * 2, scanned: editions.length, oldestAt: editions.at(-1)?.generatedAt ?? null })
    } catch {
      // 补记是记录：读不到就下一次启动再补，不阻断日报装配。
    }
  })()
  return runtime
}
