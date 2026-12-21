import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function localizedTextProblem(value: unknown, label: string): string | undefined {
  if (!isRecord(value)) return `${label} 必须是 { 'zh-CN', 'en-US' } 对象`
  if (!nonEmptyString(value['zh-CN'])) return `${label} 缺少 zh-CN 文案`
  if (!nonEmptyString(value['en-US'])) return `${label} 缺少 en-US 文案`
  return undefined
}

function modulePathOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (isRecord(value) && typeof value.module === 'string') return value.module
  return undefined
}

function moduleExportProblem(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') {
    if (!value.startsWith('./') || value.includes('..')) return `${label} 必须是包内相对路径（./...）`
    return undefined
  }
  if (isRecord(value)) {
    if (!nonEmptyString(value.module) || !value.module.startsWith('./') || value.module.includes('..')) {
      return `${label}.module 必须是包内相对路径（./...）`
    }
    if (!nonEmptyString(value.export)) return `${label}.export 不能为空`
    return undefined
  }
  return `${label} 必须是路径字符串或 { module, export }`
}

export function fileExists(basePath: string): boolean {
  try {
    if (existsSync(basePath) && statSync(basePath).isFile()) return true
  } catch { /* fall through to extension candidates */ }
  for (const suffix of ['.ts', '.tsx', '.js', '.json']) {
    if (existsSync(`${basePath}${suffix}`)) return true
  }
  for (const index of ['index.ts', 'index.tsx']) {
    if (existsSync(resolve(basePath, index))) return true
  }
  return false
}

export function moduleFileProblem(packageDir: string, value: unknown, label: string): string | undefined {
  const pathProblem = moduleExportProblem(value, label)
  if (pathProblem !== undefined) return pathProblem
  const modulePath = modulePathOf(value)
  if (modulePath === undefined) return undefined
  return fileExists(resolve(packageDir, modulePath))
    ? undefined
    : `${label} 指向的文件不存在：${modulePath}`
}

/** 能力 runtime 配置出口（设计 §4.1.17）：`{ configure: { module, export } }`，文件必须在本包内。 */
export function runtimeDeclarationProblem(
  runtime: unknown,
  packageDir: string,
  label: string
): string | undefined {
  if (!isRecord(runtime) || !isRecord(runtime.configure)) {
    return `${label}: runtime 必须是 { configure: { module, export } }`
  }
  const configureRef = runtime.configure
  if (!nonEmptyString(configureRef.module) || !configureRef.module.startsWith('./') || configureRef.module.includes('..')) {
    return `${label}: runtime.configure.module 必须是包内相对路径（./...）`
  }
  if (!nonEmptyString(configureRef.export)) return `${label}: runtime.configure.export 不能为空`
  return moduleFileProblem(packageDir, configureRef, `${label} runtime.configure`)
}

const KEBAB_CASE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** 解析包内相对模块路径到实际源文件（文件、扩展名候选、目录 index）。 */
function resolveSourceFile(basePath: string): string | undefined {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.jsx`,
    `${basePath}.mjs`,
    resolve(basePath, 'index.ts'),
    resolve(basePath, 'index.tsx')
  ]
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    } catch { /* ignore unreadable candidate */ }
  }
  return undefined
}

function resolveRelativeSourceFile(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  return resolveSourceFile(resolve(dirname(fromFile), specifier))
}

function parseSourceFile(filePath: string): ts.SourceFile | undefined {
  try {
    const source = readFileSync(filePath, 'utf8')
    const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    return ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind)
  } catch {
    return undefined
  }
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node)
    && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false)
}

function localExportNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>()
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      names.add('default')
      continue
    }
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue
    if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) names.add('default')
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text)
      }
    } else if (
      (ts.isFunctionDeclaration(statement)
        || ts.isClassDeclaration(statement)
        || ts.isInterfaceDeclaration(statement)
        || ts.isTypeAliasDeclaration(statement)
        || ts.isEnumDeclaration(statement))
      && statement.name !== undefined
    ) {
      names.add(statement.name.text)
    }
  }
  return names
}

/** 源文件是否导出某名字（含具名 re-export、export * 与递归 barrel）。 */
function moduleExportsName(filePath: string, exportName: string, visited = new Set<string>()): boolean {
  const canonical = resolve(filePath)
  if (visited.has(canonical)) return false
  visited.add(canonical)
  const sourceFile = parseSourceFile(filePath)
  if (sourceFile === undefined) return false
  if (localExportNames(sourceFile).has(exportName)) return true
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)) continue
    const specifier = statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
      ? statement.moduleSpecifier.text
      : undefined
    const clause = statement.exportClause
    if (clause === undefined) {
      if (specifier === undefined || exportName === 'default') continue
      const target = resolveRelativeSourceFile(filePath, specifier)
      if (target !== undefined && moduleExportsName(target, exportName, visited)) return true
      continue
    }
    if (!ts.isNamedExports(clause)) continue
    for (const element of clause.elements) {
      if (element.name.text !== exportName) continue
      if (specifier === undefined) return true
      const target = resolveRelativeSourceFile(filePath, specifier)
      const original = element.propertyName?.text ?? element.name.text
      if (target !== undefined && moduleExportsName(target, original, visited)) return true
    }
  }
  return false
}

function sameFile(left: string, right: string): boolean {
  return resolve(left) === resolve(right)
}

/** barrel 是否把 `exportName` 从 targetFile 转出（`export { … } from` / `export * from` / 逐层 barrel）。 */
function barrelReexportsFrom(
  filePath: string,
  exportName: string,
  targetFile: string,
  visited = new Set<string>()
): boolean {
  const key = `${resolve(filePath)}\u0000${exportName}`
  if (visited.has(key)) return false
  visited.add(key)
  const sourceFile = parseSourceFile(filePath)
  if (sourceFile === undefined) return false
  if (sameFile(filePath, targetFile) && localExportNames(sourceFile).has(exportName)) return true
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)) continue
    const specifier = statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
      ? statement.moduleSpecifier.text
      : undefined
    if (specifier === undefined) continue
    const resolved = resolveRelativeSourceFile(filePath, specifier)
    if (resolved === undefined) continue
    const clause = statement.exportClause
    if (clause === undefined) {
      if (exportName === 'default') continue
      if (sameFile(resolved, targetFile)) {
        if (moduleExportsName(resolved, exportName)) return true
      } else if (barrelReexportsFrom(resolved, exportName, targetFile, visited)) return true
      continue
    }
    if (!ts.isNamedExports(clause)) continue
    for (const element of clause.elements) {
      if (element.name.text !== exportName) continue
      const original = element.propertyName?.text ?? element.name.text
      if (sameFile(resolved, targetFile)) {
        if (moduleExportsName(resolved, original)) return true
      } else if (barrelReexportsFrom(resolved, original, targetFile, visited)) return true
    }
  }
  return false
}

/** 具名 export 也可以先 import 再 export（`import { X } …; export { X }`）。 */
function barrelImportsAndExportsFrom(
  filePath: string,
  exportName: string,
  targetFile: string
): boolean {
  const sourceFile = parseSourceFile(filePath)
  if (sourceFile === undefined) return false
  if (!localExportNames(sourceFile).has(exportName)) return false
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const specifier = ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined
    if (specifier === undefined) continue
    const resolved = resolveRelativeSourceFile(filePath, specifier)
    if (resolved === undefined) continue
    const named = statement.importClause?.namedBindings
    if (named === undefined || !ts.isNamedImports(named)) continue
    for (const element of named.elements) {
      if (element.name.text !== exportName) continue
      const imported = element.propertyName?.text ?? element.name.text
      if (sameFile(resolved, targetFile)) {
        if (moduleExportsName(resolved, imported)) return true
      } else if (barrelReexportsFrom(resolved, imported, targetFile)) return true
    }
  }
  return false
}

/**
 * 能力级窗口入口声明校验（设计 §4.1.21）：逐条返回固定文案的错误，由调用方汇总进
 * `CapabilityRegistryValidationError`。
 */
export function windowEntriesProblems(
  packageDir: string,
  value: unknown,
  label: string
): readonly string[] {
  if (!Array.isArray(value)) return [`${label}: windowEntries 必须是数组`]
  const problems: string[] = []
  const seenIds = new Set<string>()
  const uiIndexFile = resolveSourceFile(resolve(packageDir, 'ui', 'index'))
  for (const raw of value) {
    if (!isRecord(raw) || !nonEmptyString(raw.id) || !KEBAB_CASE_PATTERN.test(raw.id)) {
      problems.push(`${label}: window entry id 必须是非空 kebab-case`)
      continue
    }
    const id = raw.id
    if (seenIds.has(id)) problems.push(`${label}: window entry id 重复 "${id}"`)
    else seenIds.add(id)
    const entryLabel = `${label}: window entry "${id}"`
    const component = raw.component
    if (!isRecord(component) || typeof component.module !== 'string' || typeof component.export !== 'string') {
      problems.push(`${entryLabel} component 必须是 { module, export }`)
      continue
    }
    const modulePath = component.module
    const exportName = component.export
    const modulePathValid = modulePath.startsWith('./') && !modulePath.includes('..')
    if (!modulePathValid) {
      problems.push(`${entryLabel} component.module 必须是包内相对路径（./...）`)
    }
    const exportNameValid = nonEmptyString(exportName)
    if (!exportNameValid) {
      problems.push(`${entryLabel} component.export 不能为空`)
    }
    if (!modulePathValid || !exportNameValid) continue
    const moduleFile = resolveSourceFile(resolve(packageDir, modulePath))
    if (moduleFile === undefined) {
      problems.push(`${entryLabel} component 指向的文件不存在：${modulePath}`)
      continue
    }
    if (!moduleExportsName(moduleFile, exportName)) {
      problems.push(`${entryLabel} component.export "${exportName}" 未在 ${modulePath} 导出`)
      continue
    }
    const reexported = uiIndexFile !== undefined
      && (barrelReexportsFrom(uiIndexFile, exportName, moduleFile)
        || barrelImportsAndExportsFrom(uiIndexFile, exportName, moduleFile))
    if (!reexported) {
      problems.push(`${entryLabel} 的导出 "${exportName}" 未从 ui/index.ts 转出`)
    }
  }
  return problems
}
