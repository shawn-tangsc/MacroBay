/** 产品 IPC 的渲染层调用类型（`window.platform.products.invoke` 的薄别名）。 */
export type ProductsInvoke = (productId: string, method: string, payload?: unknown) => Promise<unknown>
export type ProductEventSubscribe = (productId: string, event: string, listener: (data: unknown) => void) => () => void
