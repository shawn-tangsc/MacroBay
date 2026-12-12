import { shortOrderId } from '../../../contracts/shortOrderId'

/**
 * 短号 → 完整单号的登记口（2026-12-13 真机根因）。
 *
 * 短号 `#RWXN` 是**给人看的**，发布工具要的是完整单号；反查表得有人写。
 * 以前的写法是「先写好一个 `registerShortOrderAlias`，等有人来调」——结果生产里一个调用方都没有，
 * 只有测试在调，于是反查永远是空的，发布工具只能回 `missing-request-key`。落盘也只是把同一个洞
 * 挪了个位置：没人写，读的就永远是空文件。
 *
 * 所以这里不再提供一个「等人来登记」的函数，而是把**生成短号**和**登记**合成一件事
 * `shortOrderFor`：谁把短号递给人看，谁就当场登记过。要再造一个「只生成不登记」的入口是不可能的。
 *
 * 平台侧（发布工具）的实现由装配处注入——产品代码不把平台模块写死在这里，装配点仍是 `wirePostWorkflow`。
 */
export type ShortOrderAliasRegistrar = (short: string, requestKey: string) => void

let registrar: ShortOrderAliasRegistrar | undefined

/** 装配处注入平台实现；不注入就只生成短号、不登记（单测与未接线时的行为，不改投递语义）。 */
export function setShortOrderAliasRegistrar(next: ShortOrderAliasRegistrar | undefined): void {
  registrar = next
}

/** 生成给人看的短号，**当场登记**它指向的完整单号（空单号不登记：那是「缺」不是一单）。 */
export function shortOrderFor(requestKey: string): string {
  const short = shortOrderId(requestKey)
  if (requestKey !== '') registrar?.(short, requestKey)
  return short
}
