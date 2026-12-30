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

// Enclosing aliases and properties distinguish members of anonymous types.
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
  const assigned = new Map();

  // The shape in Extract<T, Shape> or Exclude<T, Shape> filters a union.
  function isTypeFilter(node) {
    const ref = node.parent;

    return (
      ts.isTypeLiteralNode(node) &&
      ts.isTypeReferenceNode(ref) &&
      ref.typeArguments?.[1] === node &&
      ["Extract", "Exclude"].includes(ref.typeName.text) &&
      check
        .getSymbolAtLocation(ref.typeName)
        ?.declarations?.some((d) =>
          program.isSourceFileDefaultLibrary(d.getSourceFile()),
        )
    );
  }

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

  // Object literals expose only the keys that survive later assignments.
  // For JSX, count the props supplied by the spread, even if a later prop wins.
  function readSpread(node, role) {
    const type = check.getTypeAtLocation(
      ts.isJsxSpreadAttribute(node) ? node.expression : node,
    );

    for (const part of type.isUnion() ? type.types : [type]) {
      for (const prop of part.getProperties()) {
        if (prop.valueDeclaration?.parent !== node) read(prop, role);
      }
    }
  }

  // Calls through an interface resolve to the interface member.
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
      ? [check.getContextualType(owner), ...(assigned.get(owner) ?? [])]
      : (owner.heritageClauses?.flatMap((clause) =>
          clause.types.map((type) => check.getTypeAtLocation(type)),
        ) ?? []);

    const refs = [...direct];

    for (const type of contracts) {
      const member = type?.getProperty(node.name.text);

      for (const declaration of member?.declarations ?? []) {
        // External contracts such as Storage require members even without a local call.
        if (
          ts.isObjectLiteralExpression(owner) &&
          declaration.getSourceFile().isDeclarationFile &&
          !(member.flags & ts.SymbolFlags.Optional)
        ) {
          return;
        }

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

  // Collect reads across files before checking any declaration.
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

      if (
        ts.isObjectLiteralExpression(node) &&
        node.properties.some(ts.isSpreadAssignment)
      ) {
        readSpread(node, role);
      }

      if (ts.isJsxSpreadAttribute(node)) readSpread(node, role);

      // Assigning an inferred literal to a typed variable can redirect later reads.
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isIdentifier(node.right)
      ) {
        const literal = check.getSymbolAtLocation(node.right)?.valueDeclaration
          ?.initializer;

        if (literal && ts.isObjectLiteralExpression(literal)) {
          const types = assigned.get(literal) ?? [];
          types.push(check.getContextualType(node.right)?.getNonNullableType());
          assigned.set(literal, types);
        }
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
        (isMember(node) || callable(node)) &&
        !isTypeFilter(node.parent)
      ) {
        declarations.push({ file, node });
      }

      ts.forEachChild(node, visit);
    }

    visit(source);
  }

  if (!declarations.length) throw new Error("No declarations analyzed");
  const findings = [];

  // Distinguish test and tool uses from calls in shipped code.
  for (const { file, node } of declarations) {
    const refs = readsFor(node);
    if (!refs) continue;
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

    // Callbacks can receive arguments we cannot see.
    const calls = refs
      .filter((ref) => ref.role !== "test")
      .map((ref) => ref.call);

    if (calls.length && calls.every(Boolean)) {
      checkCalls(check, fn, calls, report);
    }
  }

  return findings;
}
