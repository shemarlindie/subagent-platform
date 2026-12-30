import ts from "typescript-api";

/** Partial adds optionality to every key. Readonly preserves the original options. */
function addsOptionality(type) {
  const mapped = type.getSymbol()?.declarations?.find(ts.isMappedTypeNode);
  const modifier = mapped?.questionToken;

  return modifier && modifier.kind !== ts.SyntaxKind.MinusToken;
}

/** Check direct calls for ignored results, constant arguments and omitted options. */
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

  // An explicit `this` takes no argument at runtime.
  const parameters = fn.parameters.filter(
    (param) => param.name.text !== "this",
  );

  parameters.forEach((param, index) => {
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

    // An omitted object supplies no keys. An unknown one could supply any key.
    const provided = args.filter((arg) => arg && arg.getText() !== "undefined");

    if (!provided.length) {
      if (param.initializer || param.questionToken) {
        report(`${param.name.getText()} omitted`);
      }

      return;
    }

    const supplied = new Set();

    for (const arg of provided) {
      if (!ts.isObjectLiteralExpression(arg) && !ts.isJsxAttributes(arg)) {
        return;
      }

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

    // Keep explicit options alongside partial updates in an intersection.
    const options = check.getNonNullableType(check.getTypeAtLocation(param));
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
        report(
          ts.isIdentifier(param.name)
            ? `${param.name.text}.${prop.name} omitted`
            : `${prop.name} omitted from argument ${index + 1}`,
        );
      }
    }
  });
}
