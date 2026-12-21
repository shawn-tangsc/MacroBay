/**
 * 一格读数的「决策」：为什么读、还是不读。
 *
 * 不压成布尔：`false` 会把「格关了」「源关了」「源状态读不到」三种原因混成一种，卡片只能一直说
 * 「读不到」，读者也就不知道该去开格、去开源，还是等一次成功读取。这里保留判别式联合，让消费方
 * 按 `kind` 分开说话。
 */
export type CellReadDecision =
  | Readonly<{ kind: 'read'; sourceId: string; explicit: boolean }>
  | Readonly<{ kind: 'not-enabled' }>
  | Readonly<{ kind: 'source-disabled'; sourceId: string }>
  | Readonly<{ kind: 'source-unknown'; sourceId: string }>
