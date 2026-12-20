import { join, relative } from "node:path";

import ts from "typescript-api";

import { checkCalls } from "./callers.mjs";
import { area } from "./checkout.mjs";

function isMember(node) {
  return (
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessor(node)
  );
}

function callable(node) {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    return node;
  }

  if (
    ts.isVariableDeclaration(node) &&
    node.initializer &&
    (ts.isArrowFunction(node.initializer) ||
      ts.isFunctionExpression(node.initializer))
  ) {
    return node.initializer;
  }
}

// Type literals have no name of their own. Include the enclosing alias and
// named properties so that nested members keep their identity across edits.
function qualifiedName(node) {
  let name = node.name.text;

  for (let owner = node.parent; owner; owner = owner.parent) {
    if (owner.name?.text) name = owner.name.text + "." + name;
  }

  return name;
}

/** Resolve reads to declarations, so removing a call can flag an unchanged file. */
export function symbols({ root, files }) {
  const inputs = [...files]
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file))
    .map((file) => join(root, file));

  inputs.push(join(root, "node_modules/.cache/claude-code.d.ts"));

  const program = ts.createProgram(inputs, {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    strict: true,
    types: ["node"],
    resolveJsonModule: true,
  });

  const check = program.getTypeChecker();
  const uses = new Map();
  const declarations = [];

  function read(symbol, role, call) {
    if (symbol?.flags & ts.SymbolFlags.Alias) {
      symbol = check.getAliasedSymbol(symbol);
    }

    for (const declaration of symbol?.declarations ?? []) {
      if (declaration.getSourceFile().isDeclarationFile) continue;

      const refs = uses.get(declaration) ?? [];
      refs.push({ role, call });
      uses.set(declaration, refs);
    }
  }

  // A call through a contract resolves to its declaration, not its implementation.
  function readsFor(node) {
    const direct = uses.get(node) ?? [];

    if (
      !isMember(node) ||
      ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static
    ) {
      return direct;
    }

    const owner = node.parent;

    const contracts = ts.isObjectLiteralExpression(owner)
      ? [check.getContextualType(owner)]
      : (owner.heritageClauses?.flatMap((clause) =>
          clause.types.map((type) => check.getTypeAtLocation(type)),
        ) ?? []);

    const refs = [...direct];

    for (const type of contracts) {
      const member = type?.getProperty(node.name.text);

      for (const declaration of member?.declarations ?? []) {
        refs.push(...(uses.get(declaration) ?? []));
      }
    }

    return refs;
  }

  function reference(node, role) {
    const parent = node.parent;

    if (ts.isShorthandPropertyAssignment(parent)) {
      return read(check.getShorthandAssignmentValueSymbol(parent), role);
    }

    if (
      ts.isImportSpecifier(parent) ||
      ts.isExportSpecifier(parent) ||
      ts.isJsxClosingElement(parent)
    ) {
      return;
    }

    const access =
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      (ts.isElementAccessExpression(parent) && ts.isStringLiteralLike(node));

    if (parent.name === node && !access) return;
    const value = access ? parent : node;
    const owner = value.parent;

    if (
      ts.isBinaryExpression(owner) &&
      owner.left === value &&
      owner.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      return;
    }

    const direct =
      (ts.isCallExpression(owner) && owner.expression === value) ||
      ((ts.isJsxOpeningElement(owner) || ts.isJsxSelfClosingElement(owner)) &&
        owner.tagName === value);

    read(check.getSymbolAtLocation(node), role, direct ? owner : undefined);
  }

  // Collect reads from every file before judging declarations in any one file.
  for (const source of program.getSourceFiles()) {
    const file = relative(root, source.fileName).replaceAll("\\", "/");
    if (!files.has(file) || source.isDeclarationFile) continue;
    const role = area(file);

    function visit(node) {
      if (
        ts.isIdentifier(node) ||
        (ts.isStringLiteralLike(node) &&
          ts.isElementAccessExpression(node.parent))
      ) {
        reference(node, role);
      }

      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const key = node.propertyName ?? node.name;

        if (ts.isIdentifier(key)) {
          read(
            check.getTypeAtLocation(node.parent).getProperty(key.text),
            role,
          );
        }
      }

      if (
        role !== "test" &&
        !file.endsWith(".generated.ts") &&
        node.name &&
        ts.isIdentifier(node.name) &&
        (isMember(node) || callable(node))
      ) {
        declarations.push({ file, node });
      }

      ts.forEachChild(node, visit);
    }

    visit(source);
  }

  if (!declarations.length) throw new Error("No declarations analyzed");
  const findings = [];

  // Count test and tool reads separately so they cannot hide lost source callers.
  for (const { file, node } of declarations) {
    const refs = readsFor(node);
    const roles = new Set(refs.map((ref) => ref.role));
    const name = qualifiedName(node);

    const line =
      node.getSourceFile().getLineAndCharacterOfPosition(node.name.getStart())
        .line + 1;

    const report = (issue) => findings.push({ file, line, name, issue });

    if (isMember(node) && !roles.size) {
      report("no member read");
    } else if (roles.size && area(file) === "source" && !roles.has("source")) {
      report(roles.has("tool") ? "tool use only" : "test use only");
    }

    const fn = callable(node);
    if (!fn?.body) continue;

    // An indirect use, such as a callback, leaves the argument list unknown.
    const calls = refs
      .filter((ref) => ref.role !== "test")
      .map((ref) => ref.call);

    if (calls.length && calls.every(Boolean)) {
      checkCalls(check, fn, calls, report);
    }
  }

  return findings;
}
