/**
 * 영어 전환 점검 — 화면 코드(src)에 한국어로만 적힌 문구가 남았는지 센다.
 *
 * 화면 문구는 `L('한국어', 'English')` 처럼 두 말을 나란히 적는다 (src/lib/i18n). 이 스크립트는 소스를 문법 단위로 읽어
 * 한글이 든 문자열 · 템플릿 · JSX 글자 중 다음에 해당하지 않는 것을 "남은 문구"로 센다.
 *   - `L(…)` · `Lx(…)` 의 첫째 인자 안에 있다 (둘째 인자가 영어다)
 *   - `isEn ? 영어 : 한국어` 처럼 언어로 가른 조건식의 한국어 쪽에 있다
 *   - 그 줄이나 바로 윗줄에 `i18n-ok` 주석이 있다 (조사 처리처럼 한국어일 때만 쓰는 코드, 사람 이름 예시 등 — 까닭을 같이 적는다)
 *   - `i18n-off` 주석과 `i18n-on` 주석 사이에 있다 (한국어에만 쓰는 긴 구간을 통째로 뺄 때)
 * 주석은 문법 단위가 아니라서 세지 않는다. 테스트 파일은 보지 않는다.
 * 거꾸로 `L()` 의 둘째 인자(영어 자리)에 한글이 들어 있으면 "영어 자리에 한글"로 따로 센다.
 *
 * 사용: node scripts/check-i18n.mjs            남은 문구가 있으면 파일별 개수를 찍고 1 로 끝난다
 *       node scripts/check-i18n.mjs --list     남은 문구를 줄 번호와 함께 모두 찍는다
 *       node scripts/check-i18n.mjs src/pages  그 폴더 · 파일만
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const list = args.includes('--list')
const targets = args.filter((a) => !a.startsWith('--'))
const HANGUL = /[\u3131-\u318E\uAC00-\uD7A3]/
const WRAPPERS = new Set(['L', 'Lx'])

function files(path) {
  const st = statSync(path)
  if (st.isFile()) return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith('.d.ts') ? [path] : []
  return readdirSync(path).flatMap((name) => (name === 'test' || name === 'node_modules' ? [] : files(join(path, name))))
}

/** `isEn` · `!isEn` · `lang === 'en'` · `lang !== 'ko'` … 언어로 가른 조건인가. 영어일 때 참이면 'en', 한국어일 때 참이면 'ko' */
function langTest(node) {
  if (ts.isParenthesizedExpression(node)) return langTest(node.expression)
  if (ts.isIdentifier(node) && node.text === 'isEn') return 'en'
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = langTest(node.operand)
    return inner === 'en' ? 'ko' : inner === 'ko' ? 'en' : null
  }
  if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && node.left.text === 'lang' && ts.isStringLiteral(node.right)) {
    const eq = node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
    const ne = node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
    if (!eq && !ne) return null
    const named = node.right.text === 'en' ? 'en' : node.right.text === 'ko' ? 'ko' : null
    if (!named) return null
    return eq ? named : named === 'en' ? 'ko' : 'en'
  }
  return null
}

/** 이 노드가 한국어가 있어도 되는 자리인가 — L() 의 첫째 인자 안, 또는 언어 조건의 한국어 쪽 */
function covered(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isCallExpression(parent) && ts.isIdentifier(parent.expression) && WRAPPERS.has(parent.expression.text)) {
      return parent.arguments[0] === child ? 'ko' : parent.arguments[1] === child ? 'en' : null
    }
    if (ts.isConditionalExpression(parent) && child !== parent.condition) {
      const when = langTest(parent.condition)
      if (when) return (child === parent.whenTrue) === (when === 'ko') ? 'ko' : 'en'
    }
    if (ts.isIfStatement(parent) && child !== parent.expression) {
      const when = langTest(parent.expression)
      if (when) return (child === parent.thenStatement) === (when === 'ko') ? 'ko' : 'en'
    }
    // `isEn && <영어>` · `!isEn && <한국어>`
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === parent.right) {
      const when = langTest(parent.left)
      if (when) return when
    }
  }
  return null
}

const left = []  // 한국어로만 남은 문구
const wrong = []  // 영어 자리에 한글
for (const file of (targets.length ? targets : ['src']).flatMap((t) => files(resolve(root, t)))) {
  const text = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines = text.split('\n')
  // `i18n-off` 주석부터 `i18n-on` 주석까지는 통째로 세지 않는다 (한국어 조사 처리처럼 한국어에만 쓰는 긴 구간)
  let offNow = false
  const off = lines.map((l) => { if (/i18n-off/.test(l)) offNow = true; const v = offNow; if (/i18n-on/.test(l)) offNow = false; return v })
  const visit = (node) => {
    const stringish = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)
      || node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail
    if (stringish && HANGUL.test(node.text ?? node.getText())) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart())
      const excused = off[line] || /i18n-ok/.test(lines[line] ?? '') || /i18n-ok/.test(lines[line - 1] ?? '')
      const where = covered(node)
      const item = { file: relative(root, file).replaceAll('\\', '/'), line: line + 1, text: (node.text ?? node.getText()).trim().slice(0, 70) }
      if (where === 'en' && !excused) wrong.push(item)
      else if (where === null && !excused) left.push(item)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const byFile = (items) => Object.entries(items.reduce((acc, i) => ({ ...acc, [i.file]: (acc[i.file] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])
if (list) for (const i of [...left, ...wrong.map((w) => ({ ...w, text: `[영어 자리에 한글] ${w.text}` }))]) console.log(`${i.file}:${i.line}  ${i.text}`)
else for (const [file, n] of byFile(left)) console.log(String(n).padStart(5), file)
console.log(`\n한국어로만 남은 문구 ${left.length}곳 (파일 ${byFile(left).length}개) · 영어 자리에 한글 ${wrong.length}곳`)
process.exit(left.length + wrong.length > 0 ? 1 : 0)
