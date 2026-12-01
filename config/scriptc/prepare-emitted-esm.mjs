import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parse } from 'acorn'

const roots = process.argv.slice(2)
if (roots.length === 0) {
  throw new Error('usage: node config/scriptc/prepare-emitted-esm.mjs <emitted-js-root>...')
}

function* jsFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* jsFiles(path)
    } else if (entry.name.endsWith('.js')) {
      yield path
    }
  }
}

function withRuntimeExtension(file, specifier) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return specifier
  }
  const base = resolve(dirname(file), specifier)
  if (existsSync(base) && statSync(base).isFile()) {
    return specifier
  }
  if (existsSync(`${base}.js`)) {
    return `${specifier}.js`
  }
  if (existsSync(join(base, 'index.js'))) {
    return `${specifier}/index.js`
  }
  return specifier
}

const patterns = [
  /(\bfrom\s*["'])(\.{1,2}\/[^"']+)(["'])/g,
  /(\bimport\s*\(\s*["'])(\.{1,2}\/[^"']+)(["']\s*\))/g,
  /(\bimport\s*["'])(\.{1,2}\/[^"']+)(["'])/g,
  /(\bexport\s*\*\s*from\s*["'])(\.{1,2}\/[^"']+)(["'])/g
]

function replaceCommonJsModuleGlobals(source) {
  let ast
  try {
    ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' })
  } catch {
    return source
  }
  const replacements = []
  const visit = (value) => {
    if (!value || typeof value !== 'object') {
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item)
      }
      return
    }
    if (
      value.type === 'Identifier' &&
      (value.name === '__dirname' || value.name === '__filename')
    ) {
      replacements.push([
        value.start,
        value.end,
        `import.meta.${value.name === '__dirname' ? 'dirname' : 'filename'}`
      ])
    }
    for (const item of Object.values(value)) {
      visit(item)
    }
  }
  visit(ast)
  for (const [start, end, replacement] of replacements.toReversed()) {
    source = `${source.slice(0, start)}${replacement}${source.slice(end)}`
  }
  return source
}

const jsonImport =
  /(\bimport\s+(?:[^'"]+\s+from\s+)?["']\.{1,2}\/[^"']+\.json["'])(?!\s*with\b)(\s*;)/g

// Node ESM exposes this CommonJS package only as its default export.
const xtermHeadlessNamed = /import\s*\{\s*Terminal\s*\}\s*from\s*(["'])@xterm\/headless\1\s*;/g

let rewritten = 0
for (const root of roots) {
  writeFileSync(join(root, 'package.json'), '{\n  "type": "module"\n}\n')
  for (const file of jsFiles(root)) {
    const beforeAll = readFileSync(file, 'utf8')
    let source = beforeAll
    for (const pattern of patterns) {
      source = source.replaceAll(
        pattern,
        (all, before, specifier, after) =>
          `${before}${withRuntimeExtension(file, specifier)}${after}`
      )
    }
    source = source.replaceAll(
      xtermHeadlessNamed,
      "import xtermHeadlessDefault from '@xterm/headless';\nconst { Terminal } = xtermHeadlessDefault;"
    )
    source = source.replaceAll(jsonImport, "$1 with { type: 'json' }$2")
    source = replaceCommonJsModuleGlobals(source)
    if (source !== beforeAll) {
      writeFileSync(file, source)
      rewritten += 1
    }
  }
}
console.log(`prepared ${rewritten} emitted esm files`)
