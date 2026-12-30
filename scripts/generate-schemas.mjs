import { glob, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

import { format, resolveConfig } from "prettier";
import { generate } from "ts-to-zod";

async function discover(root, pattern) {
  const paths = [];

  for await (const path of glob(pattern, { cwd: root })) {
    paths.push(resolve(root, path));
  }

  return paths.sort();
}

async function collectPublicSchemas(root, contracts) {
  const publicSchemas = new Map(
    contracts.map(({ output }) => [output, new Set()]),
  );

  // Inspect fresh output so cross-contract imports count on the first run,
  // and a stale generated file cannot keep a helper public.
  function collect(file, source) {
    const imports =
      /(?:import|export)\s+(?:type\s+)?(?:\{([^}]+)\}|\*\s+as\s+[\w$]+)\s+from\s+["']([^"']+)["']/gs;

    for (const match of source.matchAll(imports)) {
      const [, namedImports, specifier] = match;

      const importedPath = resolve(dirname(file), specifier);

      const schemas = publicSchemas.get(importedPath);

      if (!schemas) continue;

      if (namedImports === undefined) {
        schemas.add("*");
        continue;
      }

      for (const name of namedImports.split(",")) {
        const imported = name
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)[0];

        if (imported) schemas.add(imported);
      }
    }
  }

  for (const { output, source } of contracts) collect(output, source);

  for (const file of await discover(root, "src/**/*.{ts,tsx,js,mjs}")) {
    if (!publicSchemas.has(file)) collect(file, await readFile(file, "utf8"));
  }

  return publicSchemas;
}

function modulePath(from, to) {
  // Module imports need forward slashes even when filesystem paths use backslashes.
  const path = relative(dirname(from), to).replaceAll("\\", "/");

  return path.startsWith(".") ? path : `./${path}`;
}

async function schemaSource({ input, output }, contracts) {
  const result = generate({
    sourceText: await readFile(input, "utf8"),
    inputOutputMappings: contracts.map((mapping) => ({
      input: modulePath(input, mapping.input),
      output: modulePath(output, mapping.output),
    })),
  });

  if (result.errors.length) throw new Error(result.errors.join("\n"));

  const generated = result
    .getZodSchemasFile(modulePath(output, input))
    .replaceAll("z.ZodSchema<", "z.ZodType<")
    // Bundlers can drop unused parts of a namespace import only.
    .replace('import { z } from "zod";', 'import * as z from "zod";');

  // Unmapped imports silently drop validation.
  if (/\bz\.any\(\)/.test(generated)) {
    throw new Error(
      `Permissive validator in ${input}; import its types from a discovered contract.`,
    );
  }

  return generated;
}

/** Export roots and imported helpers. A recursive reference alone keeps a root public. */
function publicSource(generated, publicNames) {
  const declarations = [
    ...generated.matchAll(/^(?:export )?const (\w+Schema)\b/gm),
  ];

  const internalSchemas = new Set();

  for (const [index, declaration] of declarations.entries()) {
    const body = generated.slice(
      declaration.index,
      declarations[index + 1]?.index,
    );

    for (const [name] of body.matchAll(/\b\w+Schema\b/g)) {
      if (name !== declaration[1]) internalSchemas.add(name);
    }
  }

  return generated.replace(
    /^export const (\w+Schema)\b/gm,
    (declaration, name) =>
      publicNames.has("*") ||
      publicNames.has(name) ||
      !internalSchemas.has(name)
        ? declaration
        : declaration.replace(/^export /, ""),
  );
}

/** Generate or check validators without changing the caller's working directory. */
export async function generateSchemas({
  root = process.cwd(),
  check = false,
} = {}) {
  root = resolve(root);

  const contracts = (await discover(root, "src/**/*-contract.ts")).map(
    (input) => ({
      input,
      output: input.replace(/\.ts$/, ".generated.ts"),
    }),
  );

  if (!contracts.length) {
    throw new Error(
      "No schema contracts found under src. Run this command from the project root.",
    );
  }

  for (const contract of contracts) {
    contract.source = await schemaSource(contract, contracts);
  }

  const publicSchemas = await collectPublicSchemas(root, contracts);

  for (const { output, source } of contracts) {
    const formatted = await format(
      publicSource(source, publicSchemas.get(output)),
      {
        ...(await resolveConfig(output)),
        filepath: output,
      },
    );

    if (check) {
      const current = await readFile(output, "utf8").catch((error) => {
        if (error.code === "ENOENT") return undefined;

        throw error;
      });

      if (current !== formatted) {
        throw new Error(
          `${current === undefined ? "Missing" : "Stale"} schema: ${relative(root, output)}. Run npm run schemas:generate.`,
        );
      }
    } else {
      await writeFile(output, formatted);
    }
  }
}

if (import.meta.main) {
  await generateSchemas({ check: process.argv.includes("--check") });
}
