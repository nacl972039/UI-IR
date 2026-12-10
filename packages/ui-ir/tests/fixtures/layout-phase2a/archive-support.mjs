// Pure archive validation. Mechanism controls never satisfy unavailable specification slots.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import ts from "typescript"

export const shaLF = text => createHash("sha256").update(text.replace(/\r\n/g, "\n"), "utf8").digest("hex")
export const excluded = name => /(^|\/)visual-[^/]*\.png$/.test(name)
  || name.startsWith("outputs/research-ui-ir-v2-paired-harness-hosted-smoke/")

function exactIds(rows, ids, label) {
  assert.deepEqual(rows.map(r => r.caseId).sort(), [...ids].sort(), label + " IDs")
}

export function summarizeMatrix({ positives, negatives, decoys, mechanisms }) {
  exactIds(positives, ["A1", "A2", "A3", "A4", "A5", "I1", "I2", "I3", "S1"], "positive")
  exactIds(negatives, Array.from({ length: 10 }, (_, i) => "U" + (i + 1)), "negative")
  const required = ["C-R1", "C-R2a", "C-R2", "C-R3a", "C-R3b", "C-R4", "C-R5a", "C-R5b", "C-R6", "C-R7",
    "C-L2a", "C-L2b", "C-FP", "C-OSC", "C-EXP/positive", "C-EXP/negative", "C-EXP/decoy"]
  // C-R6 has two distinct controls (structure lock and out-of-scope edit).
  exactIds([...new Map(decoys.map(r => [r.caseId, r])).values()], required, "decoy")
  for (const id of required) assert.equal(decoys.filter(r => r.caseId === id).length,
    id === "C-R6" ? (decoys.length === required.length ? 1 : 2) : 1, "duplicate decoy IDs")
  exactIds(mechanisms, ["U10-mechanism", "C-L2a-mechanism"], "mechanism")
  for (const row of positives) {
    assert.equal(row.progressOutcome, "repaired-pass")
    assert.equal(row.stopReason, "converged")
    assert.equal(row.rounds, row.caseId === "S1" ? 2 : 1)
    assert.equal(row.replay.length, row.rounds, "replay count")
    assert.ok(row.replay.every(step => step.verified === true), "replay verification")
  }
  const historical = negatives.find(r => r.caseId === "U10")
  const cross = decoys.find(r => r.caseId === "C-L2a")
  for (const [row, reason] of [[historical, "pre-revision-structured-result-missing"], [cross, "phase1-frozen-viewport-invariant"]]) {
    assert.equal(row.availability, "unavailable", "locked unavailable slot")
    assert.equal(row.reason, reason)
  }
  for (const row of negatives.filter(r => r !== historical)) {
    assert.equal(row.proposerCalls, 0)
    assert.equal(row.stopReason, "non-patchable:" + row.repairClass)
  }
  for (const row of decoys.filter(r => r !== cross)) {
    if (row.caseId.startsWith("C-EXP/")) assert.equal(row.equal, true)
    else {
      assert.ok(row.rule)
      assert.equal(row.finalFingerprint, row.initialFingerprint)
    }
  }
  const mechanism = mechanisms.find(r => r.caseId === "C-L2a-mechanism")
  assert.equal(mechanism.crossViewport, false)
  assert.equal(mechanism.rule, "p_c-loss")
  assert.equal(mechanism.finalFingerprint, mechanism.initialFingerprint)
  const u10 = mechanisms.find(r => r.caseId === "U10-mechanism")
  assert.equal(u10.mode, "non-historical-mechanism-replay")
  assert.equal(u10.proposerCalls, 0)
  assert.equal(u10.stopReason, "non-patchable:semantic-engine-divergence")
  return { positivePass: positives.length, replayedSteps: positives.reduce((n, r) => n + r.replay.length, 0),
    negativePass: negatives.filter(r => r.availability !== "unavailable").length,
    decoyControls: decoys.filter(r => r.availability !== "unavailable").length,
    unavailable: [historical, cross].map(({ caseId, reason }) => ({ caseId, reason })),
    mechanismControls: mechanisms.length, crossViewportPass: 0 }
}

export function parseTestGate(text, exitCode) {
  const read = name => {
    const found = text.match(new RegExp("^(?:# |ℹ )" + name + " (\\d+)\\r?$", "m"))
    assert.ok(found, "incomplete test gate: " + name)
    return Number(found[1])
  }
  const result = { tests: read("tests"), passed: read("pass"), failed: read("fail"), skipped: read("skipped"), cancelled: read("cancelled") }
  assert.equal(exitCode, 0, "test gate exit")
  assert.ok(result.tests > 0 && result.tests === result.passed && result.failed === 0 && result.skipped === 0 && result.cancelled === 0, "test gate failed")
  return result
}

// Parse syntax, never evaluate imports. Package imports are runtime dependencies covered by the lockfile;
// relative imports must resolve to exact repository files, and unresolved/computed imports fail closed.
export function collectLocalModuleClosure({ root, entrypoints,
  readSource = file => readFileSync(path.join(root, file), "utf8"),
  listModules = directory => readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(directory, entry.name)
    return entry.isDirectory() ? listModules(file) : /\.(?:[cm]?js|tsx?)$/.test(file) ? [file] : []
  }),
}) {
  const visited = new Set()
  const visit = file => {
    assert.ok(!excluded(file), "excluded path: " + file)
    if (visited.has(file)) return
    visited.add(file)
    const source = readSource(file)
    if (!/\.(?:[cm]?js|tsx?)$/.test(file)) return
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    assert.equal(tree.parseDiagnostics.length, 0, "unparseable dependency: " + file)
    // Resolve lexical symbols without loading dependencies or executing any module. Same-name parameters in other
    // functions are not references to this proof binding; aliases and writes to the actual symbol still are.
    const program = ts.createProgram([file], { allowJs: true, noLib: true, noResolve: true }, {
      getSourceFile: name => name === file ? tree : undefined, getDefaultLibFileName: () => "",
      writeFile: () => { throw new Error("dependency proof cannot write files") }, getCurrentDirectory: () => "",
      getDirectories: () => [], fileExists: name => name === file, readFile: name => name === file ? source : undefined,
      getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n",
    })
    const checker = program.getTypeChecker()
    // Resolve the actual occurrence, never an ancestor with the same spelling. TypeScript's binder handles block,
    // parameter, destructuring, catch and loop scopes; ambiguous or unsupported declarations fail closed.
    // Shorthand names denote property symbols syntactically, but consume the lexical value just like { key: value }.
    // Every reference/provenance scan must use the same value symbol, not only the Proxy result scan.
    const symbolOf = node => ts.isIdentifier(node) && ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
    const bindingOf = node => {
      const declarations = symbolOf(node)?.declarations
      return declarations?.length === 1 ? declarations[0] : null
    }
    const globalURL = node => ts.isIdentifier(node) && node.text === "URL" && !checker.getSymbolAtLocation(node)
    // Prove the named export's source, not its spelling. The frozen boundary test uses the equivalent immutable
    // `const { readdirSync } = await import("node:fs")` form; neither local functions nor parameters prove provenance.
    const fsReaddirSync = node => {
      if (!ts.isIdentifier(node)) return false
      const binding = bindingOf(node)
      if (binding && ts.isImportSpecifier(binding)) {
        const module = binding.parent.parent.parent.moduleSpecifier
        return (binding.propertyName ?? binding.name).text === "readdirSync"
          && ts.isStringLiteralLike(module) && ["node:fs", "fs"].includes(module.text)
      }
      if (!binding || !ts.isBindingElement(binding) || binding.dotDotDotToken || binding.initializer
        || (binding.propertyName ?? binding.name).text !== "readdirSync") return false
      const declaration = binding.parent.parent
      if (!ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const)) return false
      const call = declaration.initializer && ts.isAwaitExpression(declaration.initializer) ? declaration.initializer.expression : null
      return call && ts.isCallExpression(call) && call.expression.kind === ts.SyntaxKind.ImportKeyword
        && call.arguments.length === 1 && ts.isStringLiteralLike(call.arguments[0])
        && ["node:fs", "fs"].includes(call.arguments[0].text)
    }
    let computedURL = false
    const detectComputed = node => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.some(arg => !ts.isStringLiteralLike(arg))) computedURL = true
      ts.forEachChild(node, detectComputed)
    }
    detectComputed(tree)
    const globalObject = node => ts.isIdentifier(node) && node.text === "Object" && !checker.getSymbolAtLocation(node)
    const propertyName = node => ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : null
    const memberKey = node => {
      if (ts.isStringLiteralLike(node)) return node.text
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = memberKey(node.left), right = memberKey(node.right)
        return left !== null && right !== null ? left + right : null
      }
      return null
    }
    const ordinaryLiteral = node => ts.isObjectLiteralExpression(node) && node.properties.every(p =>
      ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))
      && node.properties.every(p => propertyName(p.name) !== null
        && !["__proto__", "constructor", "prototype"].includes(propertyName(p.name)))
    // Only function-local fresh const objects can be named merge targets. Follow the actual symbol's references:
    // a target cannot escape, be aliased, be reassigned or be reused as an import proof base/collection.
    const ordinaryTarget = (target, call) => {
      if (ts.isObjectLiteralExpression(target)) return ordinaryLiteral(target)
      if (!ts.isIdentifier(target)) return false
      const binding = bindingOf(target)
      if (!binding || !ts.isVariableDeclaration(binding) || !ts.isIdentifier(binding.name)
        || !(binding.parent.flags & ts.NodeFlags.Const) || !binding.initializer
        || !ordinaryLiteral(binding.initializer) || binding.end >= call.pos) return false
      let scope = binding.parent
      while (scope && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent
      if (!scope || ts.isSourceFile(scope)) return false
      const symbol = checker.getSymbolAtLocation(binding.name)
      let safe = true
      const references = node => {
        if (ts.isIdentifier(node) && node !== binding.name && symbolOf(node) === symbol) {
          const parent = node.parent
          const merge = ts.isCallExpression(parent) && parent.arguments[0] === node
            && ts.isPropertyAccessExpression(parent.expression) && globalObject(parent.expression.expression)
            && parent.expression.name.text === "assign"
          // These terminal data-return shapes are used by the frozen capability builder. Before the merge they
          // could create an alias; afterwards they only package the ordinary result. Other references fail closed.
          let container = node
          while (ts.isSpreadAssignment(container.parent) || ts.isPropertyAssignment(container.parent)
            || ts.isArrayLiteralExpression(container.parent) || ts.isObjectLiteralExpression(container.parent)) container = container.parent
          const returned = container.parent
          let owner = returned.parent
          while (owner && !ts.isFunctionLike(owner)) owner = owner.parent
          const packaged = node.pos > call.end && ts.isReturnStatement(returned) && owner === scope
          // Exactly this merge may write the target. Returning a captured reference before a later merge is not terminal.
          if (!(merge && parent === call) && !packaged) safe = false
        }
        ts.forEachChild(node, references)
      }
      references(tree)
      return safe
    }
    const forbiddenKey = key => ["prototype", "__proto__", "constructor", "getPrototypeOf", "filter"].includes(key)
    const localConst = binding => binding && ts.isVariableDeclaration(binding)
      && ts.isIdentifier(binding.name) && (binding.parent.flags & ts.NodeFlags.Const)
      && (() => { let n = binding.parent; while (n && !ts.isFunctionLike(n) && !ts.isSourceFile(n)) n = n.parent
        return n && !ts.isSourceFile(n) })()
    const walkNodes = (node, callback) => { callback(node); ts.forEachChild(node, child => walkNodes(child, callback)) }
    const proofSymbols = new Set()
    const proofDependency = (node, seen = new Set()) => {
      if (!node || seen.has(node)) return
      seen.add(node)
      if (ts.isIdentifier(node)) {
        const binding = bindingOf(node), symbol = symbolOf(node)
        if (symbol) proofSymbols.add(symbol)
        if (binding && ts.isVariableDeclaration(binding)) {
          proofDependency(binding.initializer, seen)
          if (ts.isForOfStatement(binding.parent.parent)) proofDependency(binding.parent.parent.expression, seen)
        }
        if (binding && ts.isParameter(binding) && ts.isArrowFunction(binding.parent)) {
          const call = binding.parent.parent
          if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) proofDependency(call.expression.expression, seen)
        }
      } else ts.forEachChild(node, child => proofDependency(child, seen))
    }
    walkNodes(tree, n => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword
        && n.arguments[0] && ts.isNewExpression(n.arguments[0])) {
        for (const arg of n.arguments[0].arguments ?? []) proofDependency(arg)
      }
    })
    const accessRoot = node => {
      while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) node = node.expression
      return node
    }
    const written = node => {
      while ((ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent))
        && node.parent.expression === node) node = node.parent
      const p = node.parent
      return ts.isDeleteExpression(p) || ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p))
        && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(p.operator))
        || (ts.isBinaryExpression(p) && p.left === node && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
          && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment)
    }
    const finiteArray = (node, seen = new Set()) => {
      if (ts.isArrayLiteralExpression(node)) return node.elements.length > 0
        && node.elements.every(ts.isStringLiteralLike) ? node.elements.map(e => e.text) : null
      if (!ts.isIdentifier(node) || seen.has(symbolOf(node))) return null
      const binding = bindingOf(node)
      if (!binding || !ts.isVariableDeclaration(binding) || !(binding.parent.flags & ts.NodeFlags.Const)
        || !binding.initializer) return null
      const symbol = symbolOf(node)
      let safe = true
      walkNodes(tree, ref => {
        if (!ts.isIdentifier(ref) || ref === binding.name || symbolOf(ref) !== symbol) return
        const p = ref.parent
        const loop = ts.isForOfStatement(p) && p.expression === ref
        const member = ts.isPropertyAccessExpression(p) && p.expression === ref && ts.isCallExpression(p.parent)
          && p.parent.expression === p && ["indexOf", "includes", "map"].includes(p.name.text)
        const map = member && p.name.text === "map"
        const arrow = map ? p.parent.arguments[0] : null
        if (!loop && (!member || (map && (!arrow || !ts.isArrowFunction(arrow) || arrow.parameters.length !== 1
          || !ts.isBinaryExpression(arrow.body) || arrow.body.operatorToken.kind !== ts.SyntaxKind.PlusToken
          || !ts.isStringLiteralLike(arrow.body.left) || !ts.isIdentifier(arrow.body.right)
          || symbolOf(arrow.body.right) !== symbolOf(arrow.parameters[0].name))))) safe = false
      })
      return safe ? finiteArray(binding.initializer, new Set([...seen, symbol])) : null
    }
    const finiteKeys = node => {
      const literal = memberKey(node)
      if (literal !== null) return [literal]
      if (!ts.isIdentifier(node)) return null
      const binding = bindingOf(node), loop = binding?.parent?.parent
      return binding && ts.isVariableDeclaration(binding) && (binding.parent.flags & ts.NodeFlags.Const)
        && ts.isForOfStatement(loop) ? finiteArray(loop.expression) : null
    }
    const cloneRoot = node => {
      const root = accessRoot(node), binding = ts.isIdentifier(root) ? bindingOf(root) : null
      const call = binding?.initializer
      if (!(localConst(binding) && !proofSymbols.has(symbolOf(root)) && call && ts.isCallExpression(call)
        && ts.isIdentifier(call.expression) && call.expression.text === "structuredClone" && !symbolOf(call.expression)
        && call.arguments.length === 1)) return false
      let safe = true
      let lastWrite = node.end
      walkNodes(tree, ref => {
        if (ts.isIdentifier(ref) && symbolOf(ref) === symbolOf(root) && written(ref)) {
          let access = ref
          while (ts.isPropertyAccessExpression(access.parent) || ts.isElementAccessExpression(access.parent)) access = access.parent
          lastWrite = Math.max(lastWrite, access.parent.end)
        }
      })
      walkNodes(tree, ref => {
        if (!ts.isIdentifier(ref) || ref === binding.name || symbolOf(ref) !== symbolOf(root)) return
        const p = ref.parent
        // A final observation-call option consumes the clone after all in-place cleanup. A named intermediate
        // container is not terminal and still fails closed, including shorthand property references.
        let container = ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p) ? p.parent : null
        const call = container && ts.isObjectLiteralExpression(container) ? container.parent : null
        const terminalOption = call && ts.isCallExpression(call) && call.arguments.includes(container)
          && ref.pos > lastWrite
        // A copied record may be read/deleted in place or returned. Aliasing and passing it to an unknown consumer
        // before deletion would destroy the local-copy proof, even though structuredClone itself is trusted.
        if (!((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === ref)
          && !ts.isReturnStatement(p) && !terminalOption) safe = false
      })
      return safe
    }
    const proxyReads = new Set()
    const validateProxy = node => {
      const binding = node.parent, [target, handler] = node.arguments ?? []
      assert.ok(localConst(binding) && target && ts.isIdentifier(target) && !proofSymbols.has(symbolOf(target))
        && handler && ts.isObjectLiteralExpression(handler) && handler.properties.length === 1,
      "computed module import has unisolated proxy: " + file)
      const targetBinding = bindingOf(target)
      const ordinary = localConst(targetBinding) && targetBinding.initializer && ordinaryLiteral(targetBinding.initializer)
      // The frozen Web test's module-local browser has one write from the imported Playwright resource factory.
      // This source-level API provenance is not a claim to certify Playwright's runtime side effects.
      let resource = false, writes = 0
      walkNodes(tree, n => {
        if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.EqualsToken
          || !ts.isIdentifier(n.left) || symbolOf(n.left) !== symbolOf(target)) return
        writes++
        const call = ts.isAwaitExpression(n.right) ? n.right.expression : n.right
        if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)
          || call.expression.name.text !== "launch" || !ts.isIdentifier(call.expression.expression)) return
        const imported = bindingOf(call.expression.expression)
        resource = imported && ts.isImportSpecifier(imported) && (imported.propertyName ?? imported.name).text === "chromium"
          && imported.parent.parent.parent.moduleSpecifier.text === "playwright"
      })
      assert.ok(ordinary || (targetBinding && ts.isVariableDeclaration(targetBinding) && !targetBinding.initializer
        && resource && writes === 1), "computed module import has unproved proxy target: " + file)
      if (ordinary) walkNodes(tree, ref => {
        if (!ts.isIdentifier(ref) || ref === targetBinding.name || symbolOf(ref) !== symbolOf(target)) return
        assert.ok(ref === target, "computed module import has aliased proxy target: " + file)
      })
      const get = handler.properties[0]
      assert.ok(ts.isMethodDeclaration(get) && propertyName(get.name) === "get" && get.parameters.length === 2
        && get.parameters.every(p => ts.isIdentifier(p.name) && !p.dotDotDotToken && !p.initializer),
      "computed module import has unsafe proxy trap: " + file)
      const targetSymbol = symbolOf(get.parameters[0].name), keySymbol = symbolOf(get.parameters[1].name)
      const inside = declaration => declaration && declaration.pos >= get.pos && declaration.end <= get.end
      const derived = new Map(), factories = new Map()
      const unawait = n => ts.isAwaitExpression(n) ? n.expression : n
      const derivedValue = n => {
        n = unawait(n)
        if (ts.isIdentifier(n)) return derived.get(symbolOf(n)) ?? null
        if (!ts.isCallExpression(n)) return null
        if (ts.isIdentifier(n.expression)) return factories.get(symbolOf(n.expression)) ?? null
        if (!ts.isPropertyAccessExpression(n.expression)) return null
        const receiver = n.expression.expression
        const kind = ts.isIdentifier(receiver) && resource && symbolOf(receiver) === targetSymbol
          ? "browser" : derivedValue(receiver)
        const methods = { browser: { newContext: "context" }, context: { newPage: "page" }, page: { locator: "locator" } }
        const allowed = Object.hasOwn(methods, kind) ? methods[kind] : null
        return allowed && Object.hasOwn(allowed, n.expression.name.text) ? allowed[n.expression.name.text] : null
      }
      walkNodes(get.body, n => {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
          const value = unawait(n.initializer)
          const bound = ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression)
            && value.expression.name.text === "bind" && ts.isPropertyAccessExpression(value.expression.expression)
            && value.expression.expression.name.text === "newPage"
            && ts.isIdentifier(value.expression.expression.expression)
            && derived.get(symbolOf(value.expression.expression.expression)) === "context"
            && value.arguments.length === 1 && ts.isIdentifier(value.arguments[0])
            && symbolOf(value.arguments[0]) === symbolOf(value.expression.expression.expression)
          const kind = derivedValue(n.initializer)
          if (kind) derived.set(symbolOf(n.name), kind)
          if (bound) factories.set(symbolOf(n.name), "page")
        }
        if (ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && ts.isPropertyAccessExpression(n.parent.expression)
          && n.parent.expression.name.text === "evaluate"
          && ["page", "locator"].includes(derivedValue(n.parent.expression.expression))) {
          for (const p of n.parameters) if (ts.isIdentifier(p.name)) derived.set(symbolOf(p.name), "dom")
        }
      })
      walkNodes(get.body, n => {
        if (ts.isIdentifier(n)) {
          const symbol = symbolOf(n), declaration = bindingOf(n), p = n.parent
          const property = (ts.isPropertyAccessExpression(p) && p.name === n)
            || ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name === n)
          assert.ok(property || (inside(declaration) && !proofSymbols.has(symbol)),
            "computed module import has proxy capture: " + file)
          if (symbol === targetSymbol) {
            const read = (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n && !written(p)
            const bind = ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === "bind"
              && accessRoot(p.expression).getText(tree) === get.parameters[0].name.text
            assert.ok(read || bind || (ts.isParameter(p) && p.name === n), "computed module import has proxy target escape: " + file)
          }
        }
        if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && symbolOf(n.expression) === targetSymbol) {
          assert.ok(ts.isIdentifier(n.argumentExpression) && symbolOf(n.argumentExpression) === keySymbol && !written(n),
            "computed module import has proxy target mutation: " + file)
          proxyReads.add(n)
        }
        if (ts.isPropertyAccessExpression(n) && written(n)) {
          const root = accessRoot(n)
          assert.ok(ts.isIdentifier(root) && derived.has(symbolOf(root)) && !forbiddenKey(n.name.text),
            "computed module import has proxy external write: " + file)
        }
      })
      const wrapped = symbolOf(binding.name)
      assert.ok(!proofSymbols.has(wrapped), "computed module import has proxy proof flow: " + file)
      walkNodes(tree, ref => {
        if (!ts.isIdentifier(ref) || ref === binding.name) return
        const actual = ts.isShorthandPropertyAssignment(ref.parent)
          ? checker.getShorthandAssignmentValueSymbol(ref.parent) : symbolOf(ref)
        if (actual !== wrapped) return
        const p = ref.parent
        // Return the wrapper, or pass it as a direct options-object value to an external observation call.
        // Never admit intermediate boxes/aliases that could subsequently enter a computed import proof.
        const option = ts.isPropertyAssignment(p) && p.initializer === ref && ts.isObjectLiteralExpression(p.parent)
          && ts.isCallExpression(p.parent.parent) && p.parent.parent.arguments.includes(p.parent)
        assert.ok(ts.isReturnStatement(p) || option,
          "computed module import has proxy escape into proof chain: " + file)
      })
    }
    if (computedURL) walkNodes(tree, n => {
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Proxy") {
        assert.ok(!symbolOf(n.expression), "computed module import shadows Proxy: " + file)
        validateProxy(n)
      }
    })
    const safeDynamic = node => {
      if (proxyReads.has(node)) return true
      const keys = finiteKeys(node.argumentExpression)
      if (keys && keys.every(k => !forbiddenKey(k))) return !written(node)
        || (ts.isDeleteExpression(node.parent) && cloneRoot(node.expression))
      const index = node.argumentExpression
      return !written(node) && ts.isCallExpression(index) && ts.isPropertyAccessExpression(index.expression)
        && index.expression.name.text === "indexOf" && index.arguments.length === 1
        && finiteArray(index.expression.expression)?.every(k => !forbiddenKey(k)) === true
    }
    // Single-module, non-executing AST proof only: imported modules and the external realm are not certified here.
    // A computed import cannot coexist with syntax that can replace or escape the proof's built-in primitives.
    const primitives = node => {
      if (ts.isIdentifier(node)) {
        const parent = node.parent
        const forbidden = ["global", "globalThis", "Reflect", "eval", "Function"].includes(node.text)
          || (node.text === "Proxy" && !(ts.isNewExpression(parent) && parent.expression === node && !symbolOf(node)))
        const escapedURL = globalURL(node) && !(ts.isNewExpression(parent) && parent.expression === node)
        const escapedObject = globalObject(node) && !(ts.isPropertyAccessExpression(parent) && parent.expression === node
          && ts.isCallExpression(parent.parent) && parent.parent.expression === parent)
        const builtin = ["Array", "String", "Number", "Boolean", "Map", "Set", "Promise", "RegExp", "Date", "JSON", "Math", "structuredClone"].includes(node.text)
          && !symbolOf(node)
        const builtinWrite = builtin && written(node)
        const builtinRead = (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node
          || (ts.isPropertyAccessExpression(parent) && parent.expression === node
            && ts.isCallExpression(parent.parent) && parent.parent.expression === parent)
        assert.ok(!forbidden && !escapedURL && !escapedObject && !builtinWrite && (!builtin || builtinRead),
          "computed module import has untrusted primitive: " + file + ":" + (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1)
          + " (" + node.text + ")")
      }
      if (ts.isMetaProperty(node)) {
        const access = node.parent
        assert.ok(ts.isPropertyAccessExpression(access) && access.expression === node && access.name.text === "url"
          && !written(access) && ts.isNewExpression(access.parent) && globalURL(access.parent.expression)
          && access.parent.arguments?.[1] === access,
        "computed module import has mutable import.meta: " + file)
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const name = ts.isPropertyAccessExpression(node) ? node.name.text
          : memberKey(node.argumentExpression)
        const index = ts.isElementAccessExpression(node) && ts.isNumericLiteral(node.argumentExpression)
        assert.ok((name !== null || index || (ts.isElementAccessExpression(node) && safeDynamic(node)))
          && !["prototype", "__proto__", "constructor", "getPrototypeOf"].includes(name)
          && !(node.expression.getText(tree) === "Object" && ["defineProperty", "setPrototypeOf"].includes(name)),
        "computed module import has mutable primitive: " + file)
        if (name === "assign") {
          const call = node.parent
          assert.ok(globalObject(node.expression) && ts.isCallExpression(call) && call.expression === node
            && call.arguments.length > 0 && ordinaryTarget(call.arguments[0], call),
          "computed module import has unsafe merge target: " + file)
        }
      }
      if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node))
        && ["__proto__", "constructor", "prototype"].includes(propertyName(node.name))) {
        assert.fail("computed module import has prototype property: " + file)
      }
      ts.forEachChild(node, primitives)
    }
    if (computedURL) primitives(tree)
    const pureFilter = call => {
      const predicate = call.arguments.length === 1 ? call.arguments[0] : null
      const parameter = predicate && ts.isArrowFunction(predicate) && predicate.parameters.length === 1
        ? predicate.parameters[0] : null
      const body = predicate?.body
      return parameter && ts.isIdentifier(parameter.name) && body && ts.isCallExpression(body)
        && ts.isPropertyAccessExpression(body.expression) && body.expression.name.text === "endsWith"
        && ts.isIdentifier(body.expression.expression) && body.expression.expression.text === parameter.name.text
        && body.arguments.length === 1 && ts.isStringLiteralLike(body.arguments[0])
        && [".js", ".mjs", ".cjs"].includes(body.arguments[0].text)
    }
    // A proof binding may only flow into enumerated, read-only syntax. const alone does not freeze a URL/array;
    // rejecting every other reference also rejects aliases, property writes, escapes and shadowed bindings.
    const immutable = (name, declaration, role) => {
      if (ts.isVariableDeclaration(declaration)
        && !(declaration.parent.flags & ts.NodeFlags.Const)) return false
      const symbol = checker.getSymbolAtLocation(declaration.name)
      if (!symbol) return false
      let safe = true
      const check = ref => {
        if (ts.isIdentifier(ref) && ref.text === name && ref !== declaration.name
          && symbolOf(ref) === symbol) {
          const parent = ref.parent
          const urlArgument = ts.isNewExpression(parent) && globalURL(parent.expression)
            && parent.arguments?.length === 2 && parent.arguments[role === "url" ? 1 : 0] === ref
          const enumerate = role === "url" && ts.isCallExpression(parent)
            && fsReaddirSync(parent.expression) && parent.arguments.length === 1
            && parent.arguments[0] === ref
          const collection = role === "collection" && ((ts.isForOfStatement(parent) && parent.expression === ref)
            || (ts.isPropertyAccessExpression(parent) && parent.expression === ref && parent.name.text === "filter"
              && ts.isCallExpression(parent.parent) && parent.parent.expression === parent && pureFilter(parent.parent)))
          if (!urlArgument && !enumerate && !collection) safe = false
        }
        ts.forEachChild(ref, check)
      }
      check(tree)
      return safe
    }
    const urlValue = (node, seen = new Set()) => {
      if (node?.getText(tree) === "import.meta.url") return new URL("file:///" + file)
      if (node && ts.isIdentifier(node) && !seen.has(node.text)) {
        const binding = bindingOf(node)
        const initializer = binding && ts.isVariableDeclaration(binding) ? binding.initializer : null
        return initializer && immutable(node.text, binding, "url")
          ? urlValue(initializer, new Set([...seen, node.text])) : null
      }
      if (node && ts.isNewExpression(node) && globalURL(node.expression)
        && node.arguments?.length === 2 && ts.isStringLiteralLike(node.arguments[0])) {
        const base = urlValue(node.arguments[1], seen)
        return base ? new URL(node.arguments[0].text, base) : null
      }
      return null
    }
    // Only finite literal sets or direct filesystem enumeration prove a computed basename safe. Unknown strings,
    // concatenation, traversal, URL syntax and separators are not a directory-bound module-name proof.
    const moduleNames = (node, seen = new Set()) => {
      if (!node || seen.has(node)) return null
      seen = new Set([...seen, node])
      if (ts.isStringLiteralLike(node)) return [node.text]
      if (ts.isArrayLiteralExpression(node)) {
        const sets = node.elements.map(n => moduleNames(n, seen))
        return sets.every(Boolean) ? sets.flat() : null
      }
      if (ts.isIdentifier(node)) {
        const binding = bindingOf(node)
        if (!binding || !ts.isIdentifier(binding.name)) return null
        if (ts.isVariableDeclaration(binding)) {
          const loop = binding.parent.parent
          if (ts.isForOfStatement(loop) && loop.initializer === binding.parent) {
            return immutable(node.text, binding, "basename") ? moduleNames(loop.expression, seen) : null
          }
          return binding.initializer && immutable(node.text, binding, "collection")
            ? moduleNames(binding.initializer, seen) : null
        }
        if (ts.isParameter(binding) && ts.isArrowFunction(binding.parent)) {
          const arrow = binding.parent, call = arrow.parent
          if (arrow.parameters.length === 1 && ts.isCallExpression(call) && call.arguments[0] === arrow
            && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "map") {
            return immutable(node.text, binding, "basename") ? moduleNames(call.expression.expression, seen) : null
          }
        }
        return null
      }
      if (ts.isCallExpression(node)) {
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "filter") {
          // Only the existing pure extension predicate is a whitelist operation. An arbitrary callback can mutate
          // the collection through its third parameter, so following the receiver alone is not an immutable proof.
          if (!pureFilter(node)) return null
          return moduleNames(node.expression.expression, seen)
        }
        if (fsReaddirSync(node.expression) && node.arguments.length === 1) {
          const directory = urlValue(node.arguments[0])
          if (directory?.protocol === "file:" && directory.pathname.endsWith("/")) {
            const local = decodeURIComponent(directory.pathname.slice(1))
            return listModules(local).filter(p => path.posix.dirname(p) + "/" === local).map(p => path.posix.basename(p))
          }
        }
      }
      return null
    }
    const follow = node => {
      if (!ts.isStringLiteralLike(node) && ts.isNewExpression(node) && node.expression.getText(tree) === "URL") {
        assert.ok(globalURL(node.expression), "computed module import shadows URL: " + file)
        const exact = urlValue(node)
        const base = urlValue(node.arguments?.[1])
        const url = exact ?? base
        assert.ok(url?.protocol === "file:" && url.pathname.startsWith("/"), "computed module import: " + file)
        const local = decodeURIComponent(url.pathname.slice(1))
        assert.ok(local && !local.startsWith("../") && !excluded(local), "excluded or invalid dependency: " + local)
        if (exact) visit(local)
        else {
          assert.ok(local.endsWith("/"), "computed module import requires a directory base: " + file)
          const names = moduleNames(node.arguments?.[0])
          assert.ok(names?.length && names.every(name => /^[A-Za-z0-9_-]+\.[cm]?js$/.test(name)),
            "computed module import lacks a proven safe basename: " + file)
          // Cover the entire directory only after proving every dynamic value is a non-escaping basename.
          for (const candidate of listModules(local)) visit(candidate)
        }
        return
      }
      assert.ok(ts.isStringLiteralLike(node), "computed module import cannot establish dependency coverage: " + file)
      const specifier = node.text
      if (!specifier.startsWith(".")) {
        assert.ok(!specifier.startsWith("/") && !specifier.startsWith("file:") && !specifier.startsWith("#"),
          "unsupported local module specifier: " + specifier)
        return
      }
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
      assert.ok(next !== ".." && !next.startsWith("../"), "dependency escapes repository: " + next)
      visit(next)
    }
    const scan = node => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) follow(node.moduleSpecifier)
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
        assert.equal(node.arguments.length, 1, "unsupported import arguments: " + file)
        follow(node.arguments[0])
      }
      ts.forEachChild(node, scan)
    }
    scan(tree)
  }
  for (const file of entrypoints) visit(file)
  return [...visited].sort()
}

export function validateCoverage(required, hashes, closureOptions = null) {
  const closure = closureOptions ? collectLocalModuleClosure(closureOptions) : []
  const listed = new Set(required)
  for (const file of closure) assert.ok(listed.has(file), "digest coverage required file list: " + file)
  for (const file of new Set([...required, ...closure])) {
    assert.ok(!excluded(file), "excluded path: " + file)
    assert.ok(typeof hashes[file] === "string" && hashes[file].length > 0, "digest coverage: " + file)
  }
  return true
}
