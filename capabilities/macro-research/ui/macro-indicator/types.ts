/**
 * 宏观指标卡族（S6 第⑥层第一批）的结构类型：
 * - `MacroIndicatorCardsText`：只列这张卡/两份 copy 实际用到的字段（产品文案表本体仍留产品，S9 才搬）；
 * - `IndicatorCardsCalendarText`：日历文案里用到的唯一一处（`market.source`，宿主把产品
 *   `EconomicCalendarText` 原样传入，结构兼容）。
 */
export type IndicatorCardsCalendarText = Readonly<{ market: Readonly<{ source: string }> }>

export type MacroIndicatorCardsText = Readonly<{
  sourceFred: string
  published: Readonly<Record<'minutes' | 'hours' | 'yesterday' | 'beforeYesterday' | 'daysAgo', string>>
  countdown: Readonly<Record<'today' | 'days' | 'hoursMinutes' | 'minutes', string>>
  cardStates: Readonly<Record<
    | 'notAvailable' | 'unreadable' | 'readFailed' | 'scheduled' | 'noSuchData'
    | 'readFailedNote' | 'noSuchDataNote' | 'sourceNoValueNote'
    | 'missingCurrent' | 'missingCurrentNoPeriod' | 'notRecorded'
    | 'previousPeriodFrom' | 'noConsensus' | 'consensusSource' | 'vsPrevious',
    string
  >>
  cardFace: Readonly<Record<
    | 'whenPublished' | 'whenNext' | 'noSchedule' | 'sourceLine'
    | 'chipUp' | 'chipDown' | 'chipFlat'
    | 'expectedMissing' | 'expectedState' | 'stateMarket' | 'stateProvider' | 'stateBoth' | 'stateNoSchedule'
    | 'expectedLabel' | 'previousLabel' | 'marketLabel'
    | 'approx' | 'volume' | 'observed' | 'updatedAt' | 'beforeRelease'
    | 'expectedAllMissing' | 'loading' | 'marketLinkAria',
    string
  >>
}>
