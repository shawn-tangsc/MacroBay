/**
 * 钩子用哪个 node：**不许依赖调用方 shell 的 PATH**（2026-12-10）。
 *
 * 事故形状：钩子里那一步用 `spawnSync('node_modules/.bin/vitest', …)`，shim 的 shebang 是
 * `#!/usr/bin/env node`，于是走的是 PATH 里那个 node。这台机器 bash 默认 **v19.6.0**，
 * 而 `.nvmrc` 写 22、`engines.node` 要求 ≥22；v19 下 vitest 4 直接 `ERR_REQUIRE_ESM` 起不来，
 * 输出里没有任何「本笔提交的文件」路径，钩子的归属判据便把整步当成「红在别人那里」——**静默放行**，
 * `0fa87ac24` 带着红进 HEAD 就是这么来的。
 *
 * 这与体积那步是同一个病：**「没有结论」被当成了「通过」**。所以这里的三条：
 * 1. 版本下限只读仓库里的声明（`package.json` 的 `engines.node`、`.nvmrc`），不在代码里写死；
 * 2. 找不到满足下限的 node → 阻塞，不是「凑合用」；
 * 3. 守卫那一步跑完要看它**到底有没有跑起来**，不能只看退出码。
 */

/** 从 `engines.node`（`>=22`、`^22.11.0`、`>=22 <25`…）里取第一个出现的下限大版本。 */
export function requiredNodeMajor(input: Readonly<{ enginesNode?: string; nvmrc?: string }>): number | undefined {
  const fromEngines = /(\d+)/u.exec(input.enginesNode ?? '')?.[1]
  if (fromEngines !== undefined) return Number(fromEngines)
  const fromNvmrc = /(\d+)/u.exec((input.nvmrc ?? '').trim())?.[1]
  if (fromNvmrc !== undefined) return Number(fromNvmrc)
  return undefined
}

/** `v22.21.1` / `22.21.1` / `v19.6.0` → 大版本；读不出来给 undefined（不猜成 0，那会被当成「太旧」）。 */
export function majorOf(version: string | undefined): number | undefined {
  if (version === undefined) return undefined
  const match = /v?(\d+)\./u.exec(version.trim())
  return match === null ? undefined : Number(match[1])
}

export type NodeCandidate = Readonly<{ bin: string; version: string | undefined }>

/**
 * 挑一个满足下限的 node。
 *
 * 顺序是**声明顺序**，不排序：调用方把「当前进程的自己」放第一位，能不换就不换（换 node 意味着
 * 子进程与钩子本身跑在不同运行时上，能避免就避免）；其余候选是已知安装位置。
 *
 * `preferredMajor` 存在时（`.nvmrc` 写了确切大版本），**先找它**再退化到「任一满足下限」：
 * 声明了 22 却因为机器上还装了 24 就跑 24，等于把 `.nvmrc` 当摆设，开发机与 CI 会悄悄分叉。
 */
export function pickNode(
  candidates: readonly NodeCandidate[],
  minMajor: number,
  preferredMajor?: number
): NodeCandidate | undefined {
  const usable = candidates.filter((candidate) => {
    const major = majorOf(candidate.version)
    return major !== undefined && major >= minMajor
  })
  if (preferredMajor === undefined) return usable[0]
  return usable.find((candidate) => majorOf(candidate.version) === preferredMajor) ?? usable[0]
}

/**
 * 守卫那一步**到底跑起来了没有**——判据是**机器产物**，不是输出里的字。
 *
 * 只看退出码不行：起不来也是非零，而归属判据会把它读成「红在别人的文件上」。
 * 也不能拿「输出里出现守卫路径」当判据：我给这条写的第一版就是这么干的，实测立刻被骗——
 * 守卫路径写错时，vitest 会把**你传进去的那个过滤器**回显在报错里，于是「一条都没跑」看起来像「跑过了」。
 *
 * 所以让 vitest 自己写一份 json 报告（`--reporter=json --outputFile.json=…`）：
 * - 文件不存在 = 它根本没起来（例如 node 版本不对时 `ERR_REQUIRE_ESM`）；
 * - 文件在但一条用例都没跑 = 起来了却什么都没验（守卫路径写错）。
 * 两种都是「没有结论」，都该拦。
 */
export type GuardRunOutcome = 'ran' | 'not-run' | 'ran-nothing'

export function guardRunOutcome(input: Readonly<{ reportExists: boolean; totalTests: number | undefined }>): GuardRunOutcome {
  if (!input.reportExists) return 'not-run'
  if (input.totalTests === undefined || !Number.isFinite(input.totalTests) || input.totalTests <= 0) return 'ran-nothing'
  return 'ran'
}
