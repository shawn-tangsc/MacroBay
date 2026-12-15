#!/usr/bin/env tsx
/**
 * G4 可删除性：把 `products/` 从导入面上拿掉之后，通用层 + 能力层仍能 typecheck。
 *
 * 判据（`three-layer-topology.md` v2 §6 G4）：构造一份临时 tsconfig，程序入口只要
 * `platform/**`、`data-capabilities/**`、`products/generated/**`（外加三条环境声明，
 * 与 `tsconfig.products.json` 同源——生成的菜单会带到渲染层，渲染层要 `window.platform` 这类全局声明），
 * `tsconfig.json` 的别名表照抄，**只把 `@products/*` 改指一个不存在的哨兵目录**。
 * 于是任何一条 `@products/<产品>/…` 的 import 都会当场变成 TS2307，而 `@products/generated/*`
 * 仍然可解——这正是「产品包删掉、注册表重新生成」后的形状。
 *
 * 三条边界：
 *  - **没有结论不算通过**：生成物缺失、别名表读不到、tsc 没跑起来，一律 exit 1 并说明原因；
 *  - **不进 `verify`**：一次 tsc 约 8–11 秒，要不要进链由用户/Chief 定；这里是 `pnpm check:layer-independence`；
 *  - **只对别名写法生效**：能力层用相对路径 `../../products/…` 引用产品文件时不受别名表约束，这条会绿。
 *    那种写法由 `platform/product-registry/dataLayerBoundary.test.ts` 的 G2 覆盖（相对与别名都解析）。
 *    两条一起才闭环——单独任何一条都能被另一种写法绕过去。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** 不存在的哨兵目录：`@products/*` 全指到这里，解析必然失败。 */
const SENTINEL = '__layer_independence_no_products__'
const INCLUDE = [
  'platform/**/*.ts',
  'data-capabilities/**/*.ts',
  'data-capabilities/**/*.tsx',
  'products/generated/**/*.ts',
  // 环境声明：生成的菜单入口会 dynamic import 到渲染层页面，页面要 `window.platform` 等全局类型。
  'apps/desktop-shell/src/renderer/shared/types/platform-api.d.ts',
  'apps/desktop-shell/src/renderer/src/vite-env.d.ts',
  'apps/desktop-shell/src/renderer/shared/types/assets.d.ts'
] as const

function fail(message: string, detail?: string): never {
  console.error(`[layer-independence] ✗ ${message}`)
  if (detail !== undefined && detail.trim() !== '') console.error(detail.trim().split('\n').slice(0, 20).join('\n'))
  process.exit(1)
}

const generated = join(ROOT, 'products', 'generated', 'shellRegistry.ts')
if (!existsSync(generated)) {
  fail('products/generated/shellRegistry.ts 不存在——先跑 `pnpm generate:products`，否则这棵树缺了通用层真正依赖的那一半。')
}
if (existsSync(join(ROOT, SENTINEL))) {
  fail(`哨兵目录 ${SENTINEL} 真的存在：这条检查会失去分辨力，先把它删掉。`)
}

const base = JSON.parse(readFileSync(join(ROOT, 'tsconfig.json'), 'utf8')) as {
  compilerOptions?: { paths?: Record<string, string[]> }
}
const basePaths = base.compilerOptions?.paths ?? {}
if (basePaths['@products/*'] === undefined) {
  fail('`tsconfig.json` 的 paths 里没有 `@products/*`：没有这条边就无所谓「删除产品后能不能编译」，先补别名。')
}
/**
 * 生成注册表要**显式**留在可解析的那一侧：仓库今天只有 `@products/*` 一条通配，光把它指到哨兵目录会
 * 连 `@products/generated/*` 一起打掉（通用层十几个文件 import 它，于是整条检查永远是红的假红）。
 * TypeScript 按最长前缀选别名，所以补一条更长的 `@products/generated/*` 就能只切产品那一侧。
 */
const generatedAlias = { '@products/generated/*': ['products/generated/*'] }

const workDir = mkdtempSync(join(tmpdir(), 'macrobay-layer-independence-'))
const configPath = join(workDir, 'tsconfig.layer-independence.json')
writeFileSync(
  configPath,
  JSON.stringify(
    {
      extends: join(ROOT, 'tsconfig.json'),
      compilerOptions: {
        baseUrl: ROOT,
        // 别名表照抄仓库那份（不手写第二份），只替换 `@products/*`。
        paths: { ...generatedAlias, ...basePaths, '@products/*': [`${SENTINEL}/*`] }
      },
      include: INCLUDE.map((glob) => join(ROOT, glob))
    },
    null,
    2
  )
)

const tsc = join(ROOT, 'node_modules', '.bin', 'tsc')
if (!existsSync(tsc)) {
  rmSync(workDir, { recursive: true, force: true })
  fail('找不到 node_modules/.bin/tsc——先装依赖（`pnpm install`）。')
}

const started = Date.now()
const result = spawnSync(tsc, ['--noEmit', '-p', configPath], { cwd: ROOT, encoding: 'utf8' })
const seconds = ((Date.now() - started) / 1000).toFixed(1)
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
rmSync(workDir, { recursive: true, force: true })

if (result.error !== undefined && result.error !== null) {
  fail(`tsc 没能跑起来（${result.error.message}）`)
}
const errors = output
  .split('\n')
  .filter((line) => line.includes('error TS'))
  .map((line) => line.trim())
if (result.status !== 0 || errors.length > 0) {
  fail(
    `删掉 products/ 之后这棵树编译不过（${errors.length} 条类型错，${seconds}s）：通用层或能力层还对产品代码有依赖。`,
    errors.join('\n')
  )
}

console.log(
  `[layer-independence] ✓ 通用层 + 能力层在「产品只能经生成注册表」的导入面上 typecheck 通过（${seconds}s）`
)
console.log(`  入口：${INCLUDE.join('、')}`)
console.log(`  别名：@products/* → ${SENTINEL}/*（不存在的目录）；@products/generated/* 照旧`)
