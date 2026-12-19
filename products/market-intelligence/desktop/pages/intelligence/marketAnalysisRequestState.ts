/**
 * 一次分析请求的状态与「失败在哪」。
 *
 * 单独一份，因为请求状态机（`marketAnalysisRequestRunner`）与 hook 都要读它；类型住在 hook 里会让
 * 模块反向依赖 hook，循环一旦形成，下一次改动只能靠猜。
 */
export type AnalysisRequestState =
  | 'idle' | 'loading' | 'queued' | 'preparing' | 'still-running'
  /**
   * **成功**。此前成功被折成 `idle`，而提示行在 `idle` 时不渲染——于是「跑完了」在界面上
   * 没有任何承载者：读者看到的是转圈消失、按钮恢复、什么都没有（用户 2026-12-09「点了没反应」，
   * 实际那次 14:40:10 发起、14:41:03 发布成功）。
   * 它由 `useAnalysisRequestState` 在几秒后自动退回 `idle`，不是持久状态。
   */
  | 'published'
  | 'unavailable' | 'not-ready' | 'provider-not-ready' | 'insufficient-evidence' | 'internal-failure' | 'failed' | 'already-available'
  /** 周档：本周已经跑过（手动与定时共用同一条），不是失败。 */
  | 'weekly-already-ran'
  /**
   * 运行结束了但没有产出，且**不是失败**（stale / skipped / cancelled / superseded，2026-12-20）：
   * 不显示「这次没跑成，可点重新分析」那类失败话术。
   */
  | 'not-published'

/**
 * Where a failed request failed.
 *
 * A refusal before a run exists ("the service said no") and a run that finished without
 * publishing are different failures, and rendering both as "the request did not go through"
 * told the reader nothing about the analysis they had just asked for.
 */
export type AnalysisRequestFailure = 'request' | 'run'
