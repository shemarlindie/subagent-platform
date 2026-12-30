import { statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

/** Visit static module paths, including dynamic imports with a fixed specifier. */
export function importSources(check) {
  function visit(declaration) {
    const { source } = declaration;

    const value =
      source?.type === "TemplateLiteral" && !source.expressions.length
        ? source.quasis[0].value.cooked
        : source?.value;

    if (typeof value !== "string") return;
    // Vite can append a loader query to an asset import.
    check(source, value.split(/[?#]/)[0], declaration);
  }

  return {
    ImportDeclaration: visit,
    ExportNamedDeclaration: visit,
    ExportAllDeclaration: visit,
    ImportExpression: visit,
    TSImportType: visit,
  };
}

export const relativeImports = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      file: "Use the relative path to the source file, including its extension.",
    },
  },
  create(context) {
    return importSources((source, path) => {
      if (!/^\.\.?(?:\/|$)/.test(path)) return;
      const target = resolve(dirname(context.filename), path);

      if (
        !extname(path) ||
        !statSync(target, { throwIfNoEntry: false })?.isFile()
      ) {
        context.report({ node: source, messageId: "file" });
      }
    });
  },
};
