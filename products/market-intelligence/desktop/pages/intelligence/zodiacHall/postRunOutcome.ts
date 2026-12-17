/**
 * 兼容薄壳（B2b-2a）：实现已搬到主进程可用的 `service/intelligence/askbot/postRunOutcome`
 * （殿结论端口在主进程读同一份，不许两处各判一次）；旧引用路径只转出，B2b-2b 删。
 */
export * from '../../../../service/intelligence/askbot/postRunOutcome'
