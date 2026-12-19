/**
 * 一格的「没启用」：**有值 = 这一格被读者关掉了**。
 * 与产品 `features/industry/shared/sourceCellOff` 同形（结构类型，不引产品）。
 */
export type SourceCellOff = Readonly<{ sourceLabel: string; onOpenSources: () => void }>
