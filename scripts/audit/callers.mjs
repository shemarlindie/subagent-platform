import ts from "typescript-api";

/** Partial adds optionality to every key. Readonly preserves the original options. */
function addsOptionality(type) {
  const mapped = type.getSymbol()?.declarations?.find(ts.isMappedTypeNode);
  const modifier = mapped?.questionToken;

  return modifier && modifier.kind !== ts.SyntaxKind.MinusToken;
}

/** Only infer omissions when every direct caller supplies a known argument list. */
export function checkCalls(check, fn, calls, report) {
  if (
    calls.every(
      (call) =>
        ts.isCallExpression(call) &&
        ts.isExpressionStatement(
          ts.isAwaitExpression(call.parent) ? call.parent.parent : call.parent,
        ),
    )
  ) {
    const result = check.getReturnTypeOfSignature(
      check.getSignatureFromDeclaration(fn),
    );

    const value = check.getAwaitedType(result) ?? result;

    if (
      !(
        value.flags &
        (ts.TypeFlags.VoidLike |
          ts.TypeFlags.Never |
          ts.TypeFlags.Any |
          ts.TypeFlags.Unknown)
      )
    ) {
      report("result ignored");
    }
  }

  if (calls.some((call) => call.arguments?.some(ts.isSpreadElement))) return;

  fn.parameters.forEach((param, index) => {
    const args = calls.map(
      (call) =>
        call.arguments?.[index] ?? (index === 0 ? call.attributes : undefined),
    );

    const first = args[0]?.getText();

    if (
      (first === "true" || first === "false") &&
      args.every((arg) => arg?.getText() === first)
    ) {
      report(`${param.name.getText()} always ${first}`);
    }

    if (
      (param.initializer || param.questionToken) &&
      args.every((arg) => !arg || arg.getText() === "undefined")
    ) {
      report(`${param.name.getText()} omitted`);
    }

    if (
      !args.every(
        (arg) =>
          arg && (ts.isObjectLiteralExpression(arg) || ts.isJsxAttributes(arg)),
      )
    ) {
      return;
    }

    const supplied = new Set();

    for (const arg of args) {
      for (const prop of arg.properties) {
        if (!prop.name || ts.isComputedPropertyName(prop.name)) return;
        supplied.add(prop.name.text);
      }

      if (
        ts.isJsxAttributes(arg) &&
        ts.isJsxOpeningElement(arg.parent) &&
        arg.parent.parent.children.length
      ) {
        supplied.add("children");
      }
    }

    const options = check.getTypeAtLocation(param);
    const parts = options.isIntersection() ? options.types : [options];
    const explicit = parts.filter((part) => !addsOptionality(part));

    for (const prop of options.getProperties()) {
      if (
        prop.flags & ts.SymbolFlags.Optional &&
        !supplied.has(prop.name) &&
        explicit.some((part) => part.getProperty(prop.name)) &&
        prop.declarations?.some(
          (d) => d.questionToken && !d.getSourceFile().isDeclarationFile,
        )
      ) {
        report(`${prop.name} omitted`);
      }
    }
  });
}
