/**
 * 提交前预检：**只拦自己这一笔**（Chief 2026-11-03 批，六条约束见 AGENTS.md「提交前的预检钩子」）。
 *
 * 为什么不是普通钩子：这个仓库是**多人共用同一个工作区**。把全仓 `tsc` 直接做成「红就拦」，
 * 别人的在途文件会把所有人的提交卡死——那两条 `Element.click` 里就有一半是别人手上没写完的。
 *
 * 但「只查工作区里的本笔文件」又漏了另一半（2026-11-05 补）：`git commit -- <路径>` 提交的是一棵
 * **与当时工作区不同的树**，编译器读工作区会看到还没进库的新模块，于是「调用方进这一笔、被调模块
 * 留在工作区」这种半条链全绿进库。现在改成：**把这一笔的树落出来（`git checkout-index`）再查**，
 * 报错一律拦——树里只有会进库的文件，不存在「别人的在途文件」这一说。
 *
 * 它补的是「单跑定向用例抓不到」的那一半（类型错、按目录扫的守卫）；**不替代** `pnpm typecheck`，
 * 也不替代 Chief 跑的全量。成本实测：5 个真实文件 6.3s（原来全仓 tsc 是 42–60s）。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { findCallers, programFiles } from './pre-commit-callers.mts'
import { fileSizeCheckVerdict, mergeSizePaths } from './pre-commit-file-size.mts'
import { guardRunOutcome, pickNode, requiredNodeMajor } from './pre-commit-node.mts'
import { notCheckedVerdict } from './pre-commit-not-checked.mts'
import { filesWithUnstagedChanges } from './pre-commit-unstaged.mts'
import { materializeCommitTree, readDeletedPaths } from './pre-commit-tree.mts'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'


const BUDGET_MS = Number(process.env.PRE_COMMIT_BUDGET_MS ?? 58_000)

/**
 * 钩子自己所在目录。**必须用它定位自己的辅助脚本**，不能用 `root`：`root` 是「正在提交的那个仓库」的
 * toplevel，在测试夹具（临时空仓库）里它没有 `scripts/`，于是 `check-file-size.mjs` 找不到、钩子以 1 退出。
 * 2026-12-01 全量红就是这条：`pre-commit-tree.test.ts` 的「工具缺席时明说没有检查」用例，期望放行却拿到 1。
 */
const HOOK_SCRIPTS = dirname(fileURLToPath(import.meta.url))
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/
/**
 * 技能正文（2026-12-11）：它不算代码（没有类型可查），但**有一条守卫必须对它生效**——
 * 「旧口径 → 新规则」自检。原来「没有代码文件就跳过整个预检」的短路，正好让这条守卫在它唯一该跑的
 * 场景（只改 SKILL.md）里从不运行：探针提交实测通过，才发现。
 */
const SKILL_FILE = /^products\/[^/]+\/agents\/skills\/[^/]+\/SKILL\.md$/
/**
 * 按目录扫的守卫：四条组件守卫 + 五条**全仓**守卫。
 *
 * 全仓那五条是 2026-11-25 补的（一轮全量里 7 条红全出自它们）：它们不在任何一条线的定向目录里，
 * 平时各线只跑自己那几个文件，于是「新增一个 IPC / 一个作业 / 一个胶囊」要等七分钟的全量才现形。
 * 成本实测：五条一起约 16s（单独跑组件四条约 5.5s），合计仍在预算内。
 *
 * 它们红在谁头上仍按下面同一套归属走（失败行里有没有本次提交的文件）。为此那三条平台守卫
 * 把 offenders 打进断言信息（`expect(list, list.join('\n'))`）：只写 `expected [] to equal []`
 * 的话钩子归不了责，只能放行。
 */
const GUARDS = [
  'platform/ui/components/icon-button/iconButtonKeyGuard.test.ts',
  'platform/ui/components/modal/modalCallSiteGuard.test.ts',
  'platform/ui/components/state/stateViewCallSiteGuard.test.ts',
  'platform/ui/components/state/textResolverGuard.test.ts',
  'platform/network/platformFetchBoundary.test.ts',
  'platform/ui/components/choice/choiceCallSiteGuard.test.ts',
  'platform/ui/theme/buttonRadiusGuard.test.ts',
  'products/market-intelligence/service/bootstrap.test.ts',
  'products/market-intelligence/service/bootstrap.jobHandlers.test.ts',
  /**
   * 体积基线的**单点绳子**（2026-12-09）：`53badf234` 把 orchestrator 推到 624 而基线仍 595，
   * 那次钩子没被调用（SKIP/--no-verify），所以规则没机会拦。这条用例进 GUARDS 后，
   * **任何一次提交**都会跑它——不是只在那笔带了该文件时才跑。
   */
  'products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.sizeGuard.test.ts',
  /**
   * 平台边界：`platform/**` 与 `apps/desktop-shell/src/**` 不许出现产品 id、不许 import 产品代码
   * （2026-12-09 加进钩子）。
   *
   * 它**扫全仓**（整个 platform 与壳层），不是只看本笔路径——这跟本文件其它九条同一个性质。
   * 慢一点（实测单条 412ms、连 node 启动约 0.8s），换来的是「别的笔带进来、本笔没碰」也能挡住：
   * 这条守卫红了四天没人看见，正是因为只在全量跑（一次七分钟）。
   *
   * 归属仍走下面同一套判据（失败行里有没有本次提交的文件）：HEAD 上已有的违规不会替别人背锅。
   */
  'platform/product-registry/productBoundary.test.ts',
  /**
   * 三层边界（2026-12-15 加进钩子）：能力层不许被通用层 import（G1）、不许 import 产品或有产品 id
   * （G2）、跨根只能走 `capabilities/<name>/index.ts`（G3）、不带界面（G5）、不直连网络（G6）。
   *
   * 它同样**扫全仓**：`capabilities/**` 里 0 个文件时是空转，但搬迁一开始就会出现第一处违规，
   * 而那种违规恰好落在「本笔没碰」的调用方上。归属仍走下面同一套判据。
   *
   * 可删除性（G4，一次 tsc）不在钩子里：它是手动门禁 `pnpm check:layer-independence`，
   * 要不要进 `verify` 由用户定。
   */
  'platform/product-registry/dataLayerBoundary.test.ts',
  'platform/product-registry/sharedSkillsGuard.test.ts',
  /**
   * **文档自检，不是内容判断**（2026-12-11，「旧口径 → 新规则」对照表）。
   *
   * 它只做两件事：① 三本 SKILL.md 正文里**不许再出现**已作废的旧句（整句匹配，表在
   * `products/market-intelligence/agents/agents/retiredSkillWording.ts`）；
   * ② 范围声明那一行必须等于当前最大 R 号。
   *
   * **它不是卡 AI 的输出**：不判稿子写得好不好、不扫渲染与投递、不做词表。它卡的是我们自己
   * 的规则文档不打架——同类已经三次（表情/tag、交付形状、R122↔R91），靠人 grep 会漏。
   *
   * 成本实测（2026-12-11，机器有负载）：加入这条后整套守卫的**边际耗时 121–409ms**，
   * 单跑该文件含 node 启动约 0.73–0.79s。低于 1 秒的门槛，所以进钩子而不是 docs:check。
   */
  'products/market-intelligence/agents/agents/retiredSkillWording.test.ts',
  /**
   * **通知批准表的签名校验**（2026-12-13 加进钩子）。
   *
   * 事故：这道闸的守卫一直写着、也一直是对的，但**它只在全量里跑**。于是「改了档位、忘了补签」的
   * 三笔（`af8902f67` 日历解读出稿、`71ef1039c` 日历补值、`22ed225d4` 群自测结论）就这样进 HEAD，
   * 签名连续三笔没更新而没人知道——最后是产品经理在做别的事时撞见 1 failed 才发现的。
   * 守卫好、但没人跑到它，等于没有守卫。
   *
   * 它扫的是**整张批准表**（不是本笔路径），所以「别人加的档没补签」也会在这里被看见；
   * 归属仍走下面同一套判据，HEAD 上已有的红不替别人背锅。
   *
   * 成本实测（2026-12-13，同一台机器，连跑实测）：单跑该文件含 node 启动 0.50–0.64s；
   * 整套守卫 12 条 9.57s → 13 条 10.12s，边际约 0.55s，基本就是一次 node 启动——纯静态计算，无网络、无 IO。
   */
  'products/market-intelligence/contracts/notificationApprovals.guard.test.ts'
]

const started = performance.now()
// spawnSync 的 timeout 必须是整数，且不能为负：超预算时只给一个最小的整数窗口。
const remaining = (floor = 5_000): number => Math.max(floor, Math.round(BUDGET_MS - (performance.now() - started)))
const elapsed = (): string => `${Math.round(performance.now() - started)}ms`
const say = (message: string): void => console.log(`[pre-commit] ${message}`)

function git(args: readonly string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

/** 跳过一次：钩子只补漏洞，不该在紧急回滚时挡路。跳过后必须自己补跑 `pnpm typecheck`。 */
if (process.env.SKIP_PRE_COMMIT === '1') {
  say('SKIP_PRE_COMMIT=1，已跳过预检。跳过的提交要自己补跑 pnpm typecheck。')
  process.exit(0)
}

let root: string
try {
  root = git(['rev-parse', '--show-toplevel'])
} catch {
  process.exit(0)
}

/**
 * 选 node：**不依赖调用方 shell 的 PATH**（2026-12-10）。
 *
 * 事故：守卫那步用 `node_modules/.bin/vitest`，shim 是 `#!/usr/bin/env node`，于是走 PATH 里那个
 * v19.6.0；`.nvmrc` 与 `engines.node` 都要求 ≥22，v19 下 vitest 4 `ERR_REQUIRE_ESM` 起不来，
 * 输出里没有任何本笔文件路径，归属判据便读成「红在别人那里」——**整步静默放行**。
 *
 * 下限只读仓库声明；找不到满足下限的 node 就阻塞（凑合用等于把门禁关掉）。
 */
function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

const nodeFloor = requiredNodeMajor({
  enginesNode: (() => {
    try {
      return (JSON.parse(readIfPresent(join(root, 'package.json')) ?? '{}') as { engines?: { node?: string } }).engines?.node
    } catch {
      return undefined
    }
  })(),
  nvmrc: readIfPresent(join(root, '.nvmrc'))
})

const nvmMajor = (() => {
  const raw = (readIfPresent(join(root, '.nvmrc')) ?? '').trim()
  const match = /v?(\d+)/u.exec(raw)
  return match === null ? undefined : Number(match[1])
})()

if (nodeFloor === undefined) {
  const verdict = notCheckedVerdict('仓库没有声明 node 版本下限（`engines.node` / `.nvmrc` 都读不到）')
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  process.exit(1)
}

/** 当前进程自己排第一：能不换就不换，换 node 等于让子进程与钩子跑在不同运行时上。 */
function nodeCandidate(bin: string): { bin: string; version: string | undefined } {
  try {
    return { bin, version: execFileSync(bin, ['-v'], { encoding: 'utf8' }).trim() }
  } catch {
    return { bin, version: undefined }
  }
}

const nvmNodes = ((): string[] => {
  const base = join(process.env.HOME ?? '', '.nvm', 'versions', 'node')
  try {
    return readdirSync(base).sort().reverse().map((dir) => join(base, dir, 'bin', 'node'))
  } catch {
    return []
  }
})()

const chosenNode = pickNode(
  [
    nodeCandidate(process.execPath),
    ...nvmNodes.map(nodeCandidate),
    nodeCandidate('/opt/homebrew/bin/node'),
    nodeCandidate('/usr/local/bin/node'),
    nodeCandidate('/usr/bin/node')
  ].filter((candidate, index, all) => all.findIndex((other) => other.bin === candidate.bin) === index && existsSync(candidate.bin)),
  nodeFloor,
  // `.nvmrc` 写了确切大版本时优先它，别因为机器上还装了更新的就把声明当摆设。
  nvmMajor
)

if (chosenNode === undefined) {
  const verdict = notCheckedVerdict(
    `找不到 node ≥ ${nodeFloor}（\`engines.node\` / \`.nvmrc\` 的下限），这次无法可靠地跑任何检查`,
    `当前进程：${process.execPath}（${process.version}）；已尝试：${[process.execPath, ...nvmNodes, '/usr/local/bin/node'].slice(0, 6).join('、')}`
  )
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  process.exit(1)
}

/**
 * 把选中的 node 放到 PATH 最前：`.bin/*` 的 shim 都是 `#!/usr/bin/env node`，一条 PATH 就覆盖
 * vitest / tsx / tsc 三个子进程，不必分别改成「node + JS 入口」（那样每处都要知道包的入口文件名）。
 */
process.env.PATH = [dirname(chosenNode.bin), process.env.PATH ?? ''].filter((part) => part !== '').join(delimiter)
if (dirname(chosenNode.bin) !== dirname(process.execPath)) {
  say(`钩子改用 node ${chosenNode.version}（当前进程 ${process.version} 低于声明下限 ${nodeFloor}）`)
}

/**
 * 本次提交涉及哪些路径。`git commit -- <path>` 会用一个**临时索引**，`--cached` 读到的就是那一份；
 * 所以这里不用 `git status`（它会混进别人未暂存的改动）。
 */
let staged: string[]
try {
  staged = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8'
  })
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
} catch (error) {
  // 连「这一笔有哪些文件」都读不出来，就等于什么都没查。同一口径：没有结论不算通过。
  const verdict = notCheckedVerdict(
    '读不出本次提交的路径（git diff --cached 失败）',
    error instanceof Error ? error.message.split('\n').slice(0, 3).join('\n') : String(error)
  )
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  process.exit(1)
}

const codeStaged = staged.filter((path) => CODE_FILE.test(path))
const skillStaged = staged.filter((path) => SKILL_FILE.test(path))
/**
 * 只改了技能正文：仍有守卫要跑（旧口径自检），但**没有类型可查**，所以跑完守卫就收工。
 */
const onlySkillFiles = codeStaged.length === 0 && skillStaged.length > 0
if (codeStaged.length === 0 && !onlySkillFiles) {
  // 纯文档/配置的提交没有类型可查，但**文档有自己的门禁**：这句话必须在跳过的同一行说出来，
  // 否则「要不要自己跑 docs:check」就只靠记性——2026-11-06 刚把它定成规矩，规矩不该依赖记忆。
  say(
    staged.length === 0
      ? '没有暂存内容，跳过预检。'
      : `本次没有代码文件，跳过预检——文档改动请自己跑 pnpm docs:check（它检查 docs/ 与 docs-private/）。`
  )
  process.exit(0)
}

const owns = (path: string): boolean => codeStaged.includes(path)
/** 归属判据要算上技能正文，否则「只改 SKILL.md」时那条红会被当成别人的。 */
const blamed = [...codeStaged, ...skillStaged]
const normalize = (path: string): string => path.replace(/^\.\//, '')

say(
  onlySkillFiles
    ? `预检 ${skillStaged.length} 个技能正文（只跑守卫，没有类型可查；预算 ${Math.round(BUDGET_MS / 1000)}s）`
    : `预检 ${codeStaged.length} 个代码文件（预算 ${Math.round(BUDGET_MS / 1000)}s）`
)

/**
 * 第二条警示：**要提交的文件同时还有未暂存改动**（只警告、不拦截）。
 *
 * `git commit -- <路径>` 提交的是工作区里那份文件的当前内容，不读暂存区：文件里留着别人的在途 hunk，
 * 按路径提交就会一起带进 HEAD。2026-11-10 真撞过一次。只警告的理由：`git add -p` 分次暂存是正常手法，
 * 把正常提交堵死比这个风险更糟。
 */
// 共享文件提示（只提示不阻断）：见 `scripts/shared-files.json` 的 why——两次「共享文件捎带」事故之后加的。
try {
  const shared = JSON.parse(readFileSync(join(root, 'scripts/shared-files.json'), 'utf8')) as { owners: Record<string, string> }
  for (const path of codeStaged) {
    const hit = Object.keys(shared.owners).find((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    if (hit !== undefined) say(`共享文件：${path} 属于「${shared.owners[hit]}」，确认你是 owner；不是就把改动交给 owner 或等它落（只提示，不阻断）。`)
  }
} catch { /* 清单缺失时静默：钩子不因为提示功能而阻断提交 */ }

const drifted = filesWithUnstagedChanges({ cwd: root, staged: codeStaged })
if (drifted.length > 0) {
  say(`注意：${drifted.length} 个要提交的文件还有未暂存改动——\`git commit -- <路径>\` 按工作区当前内容提交，`)
  say('      这些改动会跟着进库（要只交一部分，请先 `git add` 完整文件，或确认那一段是你要提交的）：')
  for (const path of drifted.slice(0, 10)) say(`      - ${path}`)
  if (drifted.length > 10) say(`      …还有 ${drifted.length - 10} 个`)
}

// ── 1. 按目录扫的守卫（组件四条 + 全仓五条）：红了也要看是谁的文件 ──────────────────────
/**
 * 让 vitest 同时写一份 json 报告：默认报告给人看，json 用来判「它到底跑起来了没有」。
 *
 * 这条判据必须来自机器产物。用「输出里出现守卫路径」判会被骗——守卫路径写错时 vitest 会把
 * 传进去的过滤器回显在报错里（2026-12-10 实测）。
 */
/**
 * 守卫清单里每一条都得真的存在。
 *
 * 实测（2026-12-10）：清单里写错一条路径，vitest 把它当过滤器，其余守卫照跑、退出码仍是 0——
 * 那条守卫就**静静地从检查里消失**了，没有任何红。清单是我们自己写的来源数据，存在性可以查。
 */
const missingGuards = GUARDS.filter((guard) => !existsSync(join(root, guard)))
if (missingGuards.length > 0) {
  const verdict = notCheckedVerdict(
    '守卫清单里有不存在的路径，这一笔没法确保每条守卫都跑了',
    missingGuards.join('\n')
  )
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  process.exit(1)
}

const guardReportDir = mkdtempSync(join(tmpdir(), 'macrobay-guards-'))
const guardReportPath = join(guardReportDir, 'guards.json')
// 一次性清理：成功、失败、后面任何一步 exit 都会走到（否则 /tmp 里每次提交留一个目录）。
process.on('exit', () => { try { rmSync(guardReportDir, { recursive: true, force: true }) } catch { /* 清理失败不改判定 */ } })
const guard = spawnSync('node_modules/.bin/vitest', [
  'run', '--reporter=default', '--reporter=json', `--outputFile.json=${guardReportPath}`, ...GUARDS
], {
  cwd: root,
  encoding: 'utf8',
  timeout: remaining()
})
if (guard.error !== undefined && guard.error !== null && (guard.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
  say('预检超时（守卫未跑完），**未拦截**，请手动跑这九条守卫。')
  process.exit(0)
}

if (guard.status !== 0) {
  const guardOutput = `${guard.stdout ?? ''}${guard.stderr ?? ''}`
  /**
   * **先判它跑没跑起来**，再判红在谁头上（2026-12-10）。
   *
   * 起不来也是非零退出码，而下面的归属判据会把「输出里没有本笔文件」读成「红在别人的文件上」——
   * 于是整步静默放行。实测：PATH 里是 v19.6.0 时 vitest 4 `ERR_REQUIRE_ESM` 起不来，
   * 输出里一个守卫文件都没有，钩子照样说「都不在本次提交的文件里」。
   *
   * 判据用我们自己的 `GUARDS` 清单（来源数据，不是猜措辞）：一个都没出现 = 没跑出结论 = 拦。
   */
  const guardReport = ((): { reportExists: boolean; totalTests: number | undefined } => {
    try {
      const parsed = JSON.parse(readFileSync(guardReportPath, 'utf8')) as { numTotalTests?: unknown }
      return { reportExists: true, totalTests: typeof parsed.numTotalTests === 'number' ? parsed.numTotalTests : undefined }
    } catch {
      return { reportExists: false, totalTests: undefined }
    }
  })()
  const guardOutcome = guardRunOutcome(guardReport)
  if (guardOutcome !== 'ran') {
    const verdict = notCheckedVerdict(
      guardOutcome === 'not-run'
        ? '守卫没能跑起来（没有写出任何结果，通常是 node 版本不对）'
        : '守卫跑起来了，但一条用例都没执行（守卫路径写错时也会这样）',
      guardOutput.trim().split('\n').slice(0, 8).join('\n')
    )
    for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
    process.exit(1)
  }
  /**
   * 守卫红在别人的文件上时同样不拦：它扫的是目录，不是「这一笔」。
   *
   * 判据是「**失败行**里有没有本次提交的文件」。以前直接拿整段输出做 `includes`，于是通过用例那几行
   * （`✓ … 某守卫.test.ts`）也会算证据：提交里只要有任何一个文件碰巧被列进测试清单，就会被别人的红拦住，
   * 而绕过去只能用 `SKIP_PRE_COMMIT=1`——2026-11-08 真机上撞到，正是「红在别处、却要跳过整道检查」。
   */
  const failureText = guardOutput
    .split('\n')
    .filter((line) => !/^\s*✓/.test(line))
    .join('\n')
  const blamesStaged = blamed.some((path) => failureText.includes(path))
  if (blamesStaged) {
    console.error('[pre-commit] ✗ 守卫有红，且命中了本次提交的文件：')
    /**
     * 摘录里**必须带上「命中本笔的那几行」**。
     *
     * 原来只筛 `FAIL` / `×`，于是提交者看到的是「有红，且命中了你的文件」，却看不到是哪一行——
     * 2026-12-09 加平台边界守卫时实测：探针文件明明被指名拦下，打出来的摘录里一个文件名都没有。
     * 被拦下却看不到理由，下一步一定是有人去用 `SKIP_PRE_COMMIT=1`，那比这条红更难收拾。
     */
    const blameLines = guardOutput
      .split('\n')
      .filter((line) => line.includes('FAIL') || line.includes('×') || blamed.some((path) => line.includes(path)))
    console.error(blameLines.slice(0, 20).join('\n'))
    console.error('[pre-commit] 紧急回滚可跳过：SKIP_PRE_COMMIT=1 git commit …')
    process.exit(1)
  }
  say('守卫有红，但都不在本次提交的文件里（别人的在途改动），本次不拦截。')
}

// 只改了技能正文：守卫（含旧口径自检）已经跑过，没有代码要类型检查，到此收工。
if (onlySkillFiles) {
  say('技能正文改动：守卫已跑，跳过类型检查与体积门禁。')
  process.exit(0)
}

// ── 2. 查「将要提交的那棵树」，不查工作区 ────────────────────────────────────────────────
//
// `git commit -- <路径>` 提交的是一棵**和当时工作区不同的树**：临时索引里只有具名路径。原来的做法是在
// 工作区里跑 tsc，于是「调用方进了这一笔、被调模块还留在工作区」这种半条链会全绿进库——编译器读到的是
// 工作区那份新模块，而进库的是旧版本（或者根本没有）。2026-11-05 就出过：抽离时把别人的半成品带上，
// 还丢了筛选条件。
//
// 改法：用 `git checkout-index -a --prefix=<tmp>/` 把**这一笔的完整树**落出来（临时索引由 git 通过
// `GIT_INDEX_FILE` 交给钩子，这里直接继承），对它跑 tsc。`tsconfig.json` 里的 `baseUrl` 与 `paths`
// 是相对声明它的配置解析的，所以把 tsc 指到树里的那份配置，`@platform/*` 等别名也一律落在树内，
// 不会漏回工作区。node_modules 软链过去：依赖不在提交范围内，但类型定义要从那儿拿。
/**
 * 临时树放在**系统临时目录**、每次一个新目录。两条理由都不是洁癖：
 *  - 原来的固定路径 `node_modules/.cache/pre-commit-tree` 在**共用 checkout** 里，两个会话同时提交会互相
 *    删对方的树（`rmSync` 在前面），症状是偶发的「文件不存在」；
 *  - `tsx` 在树内跑生成器时，路径别名解析在「树嵌在仓库自己的 node_modules 底下」这个位置会失灵
 *    （`@platform/*` 找不到，而在 /tmp 下同一棵树正常），2026-11-06 实测复现。
 */
const treeRoot = mkdtempSync(join(tmpdir(), 'macrobay-precommit-'))
/**
 * 落出「HEAD + 本笔改动」，**不是「只有这一笔的路径」**。
 *
 * 只落这一笔的话，任何「A 依赖 B 的既有内容」都会在树里缺 B：假红从这儿来（2026-11-08 两条线各一次），
 * 而每次假红的出口都是 `SKIP_PRE_COMMIT=1`。提交后仓库长什么样，才是这道检查该看的东西。
 */
try {
  materializeCommitTree({
    cwd: root,
    treeRoot,
    staged,
    deleted: readDeletedPaths(root)
  })
} catch (error) {
  // 树落不出来 ⇒ 后面任何类型错都是假的。所以这一次**什么都没验证**：没有结论就不算通过。
  const verdict = notCheckedVerdict(
    '提交树无法落出',
    error instanceof Error ? error.message.split('\n').slice(0, 5).join('\n') : String(error)
  )
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  rmSync(treeRoot, { recursive: true, force: true })
  process.exit(1)
}
/** 临时树用完就删（报错信息里已经把路径剥成仓库相对形式，作者不需要它留在磁盘上）。 */
const dropTree = (): void => { rmSync(treeRoot, { recursive: true, force: true }) }
for (const modules of ['node_modules', join('apps', 'desktop-shell', 'node_modules')]) {
  const real = join(root, modules)
  if (!existsSync(real)) continue
  mkdirSync(dirname(join(treeRoot, modules)), { recursive: true })
  symlinkSync(real, join(treeRoot, modules), 'dir')
}

/** `spawnSync` 的超时判定：`error.code === 'ETIMEDOUT'`（超时不是「跑完但红」）。 */
const timedOut = (result: ReturnType<typeof spawnSync>): boolean =>
  result.error !== undefined && result.error !== null && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT'

// ── 1.5 文件体积：只验本笔涉及的文件 ────────────────────────────────────────────────────
//
// 2026-11-28 补。同一条路径第三次发生：钩子不跑 `check:file-size`，超基线的文件照常落库，等别人
// 跑全量或关账时才发现（`newsSentimentStore.ts` 502、`CryptoIntelligenceDashboard.tsx` 490→492、
// `capitalConditionsModel.ts` 531）——那时已经进了 HEAD，只能回头补救。
//
// 三条边界，缺一条都会让这条检查变成新的绕过理由：
//  - **只验本笔路径**：树里别人的超基线文件看不见（钩子替全仓背锅就会被整条跳过）；
//  - **规则不在这里**：跑的是门禁脚本本身（`FILE_SIZE_PATHS` 模式），同一份阈值、同一份基线，
//    不复制数字——两处各写一份，早晚一边红一边绿；
//  - **基线读提交树里那份**：同一提交里更新基线是文档允许的做法（让评审看见），钩子不该判成违规。
//
// 2026-12-08 修订：**没有结论不放行**。上一版对「超预算」与「跑不起来」各打一行就放行，结果
// `platform/product-registry/validate.ts`（496 → 536）照样落库——而规则本身是对的（同一份脚本
// 单跑它当场红）。这条检查实测 400 个文件 76ms，超时只说明机器或脚本出了问题，不该被读成「没问题」。
// 预算给到 10s 只是兜底（远低于钩子总预算），绕过必须显式：`SKIP_PRE_COMMIT=1`。
const SIZE_BUDGET_MS = 10_000
const sizeStart = performance.now()
const sizeCheck = spawnSync(chosenNode.bin, [join(HOOK_SCRIPTS, 'check-file-size.mjs')], {
  cwd: treeRoot,
  encoding: 'utf8',
  timeout: SIZE_BUDGET_MS,
  // 显式指到树里那份：从环境继承会把开发者 shell 里的 `FILE_SIZE_BASELINE` 带进来。
  env: {
    ...process.env,
    // 只验**本笔**路径：树里别人的超基线文件看不见（替全仓背锅会让整条检查被绕过）。
    FILE_SIZE_PATHS: mergeSizePaths(staged).join('\n'),
    FILE_SIZE_BASELINE: join(treeRoot, 'scripts', 'file-size-baseline.json')
  }
})
const sizeMs = Math.round(performance.now() - sizeStart)
const sizeVerdict = fileSizeCheckVerdict({
  status: sizeCheck.status,
  timedOut: timedOut(sizeCheck),
  stdout: sizeCheck.stdout,
  stderr: sizeCheck.stderr,
  ...(sizeCheck.error === undefined || sizeCheck.error === null ? {} : { spawnError: sizeCheck.error.message })
})
if (sizeVerdict.decision === 'block') {
  for (const line of sizeVerdict.lines) console.error(`[pre-commit] ${line}`)
  dropTree()
  process.exit(1)
}
{
  const summary = sizeVerdict.lines.join(' ')
  if (summary !== '') say(`${summary}（${sizeMs}ms）`)
}

/**
 * 生成物必须在**这棵树里**先生成一遍，再查类型。
 *
 * `products/generated/*` 是构建期生成的、不入库（`.gitignore`），所以 `git checkout-index` 落出来的树里
 * 天然没有它们。而外壳有十几个文件 static import `@products/generated/shellRegistry`，于是**任何碰到这些
 * 文件的提交都会吃一片 `TS2307: Cannot find module` 假红** —— 只能靠 `SKIP_PRE_COMMIT=1` 绕过去。
 * 2026-11-06 一天之内绕了三次：一条检查一旦大家都习惯绕过，它等于不存在。
 *
 * 两条边界，写清楚是为了下次别再想歪：
 *  - 生成器跑在**树内**（cwd = treeRoot，脚本自己也从 `import.meta.url` 推出 workspaceRoot = 树根），
 *    所以产物落在树里，不会污染工作区，也不会把工作区那份旧产物拿来充数；
 *  - 生成失败/超时**不静默放行**：报明「这次没检查」并让作者自己跑 `pnpm typecheck`，
 *    与下面的 tsc 超时同一姿态。绝不改成「忽略生成物相关文件」——那是把检查改宽，比假红更糟。
 */
const generateStart = performance.now()
const generation = spawnSync(join(root, 'node_modules', '.bin', 'tsx'), ['scripts/generate-product-registry.mts'], {
  cwd: treeRoot,
  encoding: 'utf8',
  timeout: remaining(15_000)
})
if (timedOut(generation) || generation.status !== 0) {
  // 生成不出来 ⇒ 这棵树缺了「入库文件之外的一半」，此时 tsc 的报错全是假的，跑了也只会骗人。
  // 同一姿态：没有结论就不算通过。
  const verdict = notCheckedVerdict(
    `生成物没能在提交树里生成（${Math.round(performance.now() - generateStart)}ms）`,
    `${generation.stdout ?? ''}${generation.stderr ?? ''}`.trim().split('\n').slice(-5).join('\n')
  )
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  dropTree()
  process.exit(1)
}
if (!existsSync(join(treeRoot, 'products', 'generated', 'shellRegistry.ts'))) {
  const verdict = notCheckedVerdict('生成器跑完了但树里仍没有 products/generated/shellRegistry.ts')
  for (const line of verdict.lines) console.error(`[pre-commit] ${line}`)
  dropTree()
  process.exit(1)
}
/**
 * 环境声明（`*.d.ts`）必须一起进这棵树。
 *
 * 它们不是被 import 的，是靠「在 include 覆盖的目录里」才生效的全局声明；`files: [本次几个文件]`
 * 只要没把它们列成根，就会凭空长出 `Property 'platform' does not exist on type 'Window'` 这类假红——
 * 2026-11-05 真实发生过：产品线的一笔提交被这种假红拦下，只能用 `SKIP_PRE_COMMIT=1` 绕过，而那条
 * 应急通道一旦变成常规，检查就形同虚设。全仓只有个位数的 `.d.ts`，列成根几乎不花时间。
 * （`tsconfig.products.json` 撞的是同一个根因，那处也是漏了同一个文件。）
 */
const ambientDeclarations = execFileSync('git', ['ls-files', '*.d.ts'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .map((line) => line.trim())
  .filter((path) => path !== '' && !path.includes('node_modules') && existsSync(join(treeRoot, path)))

/**
 * 反向依赖：**程序之外引用这一笔文件的人**也要进 `files`。
 *
 * 2026-11-10 的 B4 事故：`ProviderDetail` 的 props 加了必填 `health`，设置页改了、看板抽屉
 * （`DashboardPanelDrawer.tsx`）没改。抽屉是**调用方**，不在「本次提交的文件」里，于是 tsc 的程序
 * 里根本没有它，`TS2741` 就这么进了链。钩子当时 9.7s / 预算 58s——不是超时，是范围比名字小。
 * 只展开一层：props 改动的第一个受害者就在这里，够用，也不至于把一个公共模块的全部下游都拖进来。
 */
const callerSearch = findCallers({ cwd: root, staged: codeStaged })
const callers = callerSearch.callers.filter((path) => existsSync(join(treeRoot, path)))
if (callers.length > 0) {
  say(`反向依赖：另有 ${callers.length} 个调用方一起查（${callers.slice(0, 3).join('、')}${callers.length > 3 ? ' …' : ''}）`)
}
if (callerSearch.skipped > 0) {
  say(`反向依赖还有 ${callerSearch.skipped} 个调用方超出上限，本次未纳入（只查了前 ${callers.length} 个）。`)
}

const treeConfig = join(treeRoot, 'tsconfig.pre-commit.json')
writeFileSync(
  treeConfig,
  JSON.stringify({
    extends: './tsconfig.json',
    include: [],
    files: programFiles({ staged: codeStaged, callers, ambient: ambientDeclarations })
  })
)

// 树里只有这一笔会进库的文件，所以**任何**报错都是这棵快照的问题，不必再区分「自己的 / 别人的」。
const check = spawnSync(join(root, 'node_modules', '.bin', 'tsc'), ['--noEmit', '-p', treeConfig], {
  cwd: treeRoot,
  encoding: 'utf8',
  timeout: remaining(10_000)
})

if (timedOut(check)) {
  say(`预检超时（提交树的 typecheck 超过 ${Math.round(BUDGET_MS / 1000)}s），**未拦截**，请手动跑 pnpm typecheck。`)
  dropTree()
  process.exit(0)
}

const tscOutput = `${check.stdout ?? ''}${check.stderr ?? ''}`
const allErrors = tscOutput
  .split('\n')
  .filter((line) => line.includes('error TS'))
  .map((line) => line.trim())

/**
 * tsc 是从临时树里报错的：路径有时是 `../../var/folders/…/macrobay-precommit-xxx/…`，有时是绝对路径。
 * 剥成仓库相对形式，既能给读者看，也是「这条错落在谁的文件上」的判据。
 */
const repoPathOf = (line: string): string | undefined =>
  /^(.+?)\(\d+,\d+\): error TS\d+/u
    .exec(line)?.[1]
    ?.replace(/^(?:\.\.\/)+/, '')
    .replace(treeRoot + '/', '')
    .replace(/^var\/folders\/.*?\/macrobay-precommit-[^/]+\//, '')
    .replace(/^private\/var\/folders\/.*?\/macrobay-precommit-[^/]+\//, '')
    .replace(/^\.\//, '')

/**
 * **只有落在本笔文件上的错才拦**（用户 2026-11-07 拍板）。
 *
 * 钩子查的是「这一笔的树」，但作用域工程（按文件列出的临时 tsconfig）复现不出**整棵项目**才有的
 * 环境类型：本地那份 `import.meta.glob` 声明比真实用法窄，于是会报「'query' 不存在」这类项目里
 * 并不存在的错。按目录铺 `include` 又会把整目录的兄弟文件拉进来 —— 那正是 `products/**` 的 708 条
 * 既有债，等于让每次提交替别人的历史错背锅。
 *
 * 所以判据落在归属上：报错在**本笔文件**里 → 拦（改 import/export 只带调用方的半条链就报在调用方上，
 * 照旧红）；报错在别的文件里 → 只报数量、不拦。残留风险：把本笔之外的文件改坏不会被这道门拦住，
 * 用户已知并接受（`products/**` 全量本来也看不到）。
 */
const located = allErrors.map((line) => ({ line, file: repoPathOf(line) }))
/**
 * 归属：本笔的文件，**以及本笔文件的调用方**。
 *
 * 调用方这一档是 2026-11-10 补的：改 props 的那一笔，红会落在没改过的宿主上（`TS2741`）；
 * 把它当「别人的文件」放过去，正是这次事故进链的方式。只算一层反查到的调用方，别的一律不动。
 */
const callerSet = new Set(callers)
const ownedFiles = new Set<string>([...codeStaged, ...callers])
const ownErrors = located.filter((entry) => entry.file !== undefined && ownedFiles.has(entry.file))
const foreignErrors = located.filter((entry) => !ownErrors.includes(entry))

if (foreignErrors.length > 0) {
  say(`另有 ${foreignErrors.length} 条类型错在**本笔没动的文件**里（含作用域工程复现不出的环境类型差异），本次不拦截。`)
}

if (ownErrors.length > 0) {
  console.error(`[pre-commit] ✗ 这一笔提交的树里，有 ${ownErrors.length} 条类型错落在本次提交的文件上：`)
  /**
   * 打**整行**，不是只打文件名：`error TS` 后面那句才是能照着改的东西。
   *
   * 2026-11-08 只打文件名，我在真机上被拦了一次却完全不知道错在哪，只能自己重建同一棵树跑 tsc——
   * 而重建之后是 0 条错（那是短暂的状态不一致）。**被拦下却看不到理由**，下一步一定是有人去用
   * `SKIP_PRE_COMMIT=1`，那比这条报错更难收拾。
   */
  for (const entry of ownErrors.slice(0, 20)) {
    if (entry.file !== undefined && callerSet.has(entry.file)) {
      console.error(`  （调用方：本笔改了它引用的文件，它自己没跟上）`)
    }
    // 文件路径用已剥干净的 `entry.file`，位置与错误正文从原行里取：tsc 有时给 `../../var/folders/…`
    // 相对路径、有时给绝对路径，直接打原行会露出一串读者磁盘上不存在的路径（实测过）。
    const position = /\(\d+,\d+\)/u.exec(entry.line)?.[0] ?? ''
    const message = entry.line.slice(entry.line.indexOf(': error TS'))
    console.error(`  ${entry.file ?? entry.line}${position}${message}`)
  }
  console.error('[pre-commit] 常见原因：改 import/export 的那一笔只带了调用方，被调模块还在工作区。两侧同笔带上。')
  console.error('[pre-commit] 紧急回滚可跳过：SKIP_PRE_COMMIT=1 git commit …（跳过后要补跑 pnpm typecheck）')
  dropTree()
  process.exit(1)
}

dropTree()
say(`✓ 预检通过（${elapsed()}）`)
