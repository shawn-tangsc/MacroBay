/**
 * 一格的「没启用」：**有值 = 这一格被读者关掉了**。
 *
 * 类型里只收这一种态：「读不到」由读数自己说，不由这一格表达；「没配置」也不在这里。
 * 没有第二种值，编译器就替我们守着「没人能再加一种态」。
 */
export type SourceCellOff = Readonly<{ sourceLabel: string; onOpenSources: () => void }>
