/**
 * 转发壳：期次契约的真源已随日报域搬进能力包
 * `capabilities/briefing/contracts/dailyBriefingPeriod.ts`。
 *
 * C8 删旧时删壳；在此之前产品侧只经 `@capabilities/briefing` 取同一份，不保留第二份定义。
 */
export {
  briefingPeriodConflict,
  briefingPeriodDraftIssue,
  briefingPeriodTriple,
  createDefaultBriefingPeriod,
  type BriefingPeriod,
  type BriefingPeriodDraft,
  type BriefingPeriodDraftIssue,
  type BriefingPeriodOrigin
} from '@capabilities/briefing/browser'
