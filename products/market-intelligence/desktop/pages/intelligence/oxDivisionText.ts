/**
 * 丑牛事业部块（`OxDivisionBlock`，产品内嵌在宏观指标抽屉里）自己的文案键。
 * 殿迁走后产品不再有 `zodiacHall/ZodiacHall`，这些键从原 `HALL_TEXT_KEYS` 里摘出来归本块。
 */
export const OX_DIVISION_TEXT_KEYS = Object.freeze({
  retry: 'pages.intelligence.portal.dashboard.workLog.hall.retry',
  oxDivision: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivision',
  oxDivisionLastAction: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastAction',
  oxDivisionWorkingCount: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionWorkingCount',
  oxDivisionInfoLabel: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoLabel',
  oxDivisionInfoBody: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoBody',
  oxDivisionLoading: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLoading',
  oxDivisionMembersUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMembersUnreadable',
  oxDivisionNoMembers: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoMembers',
  oxDivisionMore: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMore',
  oxDivisionArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionArchived',
  oxDivisionStatusIdle: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusIdle',
  oxDivisionStatusWorking: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusWorking',
  oxDivisionStatusDone: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusDone',
  oxDivisionStatusAbandoned: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusAbandoned',
  oxDivisionStatusArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusArchived'
} as const)
