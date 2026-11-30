/**
 * 「最近一次尝试」读口（`marketAnalysis.getLatestAttempt`）的键集——只有这一份。
 *
 * 服务端是固定投影（`latestAttemptView`），客户端是精确键集校验（`marketAnalysisTimelineClient.getLatestAttempt`）。
 * 两处各写一份的下场比别的读口更隐蔽：服务端加一个键、客户端不认，它**静默返回 `null`**——卡片
 * 不出现、不报错、也没有任何红。守卫 `latestAttemptView.test.ts` 比对服务端投影键集与这里集合相等，
 * 加键漏一处当场红。
 */
export const marketAnalysisLatestAttemptFields = Object.freeze([
  'id', 'status', 'failureCode', 'queuedAt', 'evidenceCount'
] as const)
