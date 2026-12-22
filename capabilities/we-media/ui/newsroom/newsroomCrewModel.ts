/**
 * 巳蛇 · 新闻编辑部 — 班组 6 工位（S1 真实态）。
 * 工位表固定；忙态/文字只来自真实运行单与当前棒，不再有静态循环词。
 */
export type NewsroomCrewId = 'bai' | 'cang' | 'qing' | 'mo' | 'jin' | 'yin'

export type NewsroomCrewMember = Readonly<{
  id: NewsroomCrewId
  kind: 'desk' | 'chain'
}>

export const NEWSROOM_CREW: readonly NewsroomCrewMember[] = Object.freeze([
  Object.freeze({ id: 'bai' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'cang' as const, kind: 'chain' as const }),
  Object.freeze({ id: 'qing' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'mo' as const, kind: 'chain' as const }),
  Object.freeze({ id: 'jin' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'yin' as const, kind: 'desk' as const })
])

export type CrewLine = Readonly<{ labelKey: string; value: string }>
export type CrewContent = Readonly<{ status: string; lines: readonly CrewLine[] }>
