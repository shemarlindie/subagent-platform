import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// drizzle-orm declares Apache-2.0 but omits the license file from npm.
const apache = readFileSync(
  new URL("./Apache-2.0.txt", import.meta.url),
  "utf8",
).trim();

const packageDirectory = (path) =>
  path
    .replaceAll("\\", "/")
    .match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];

/** Preserve the published text when a package includes it. */
function licenseText(directory, license) {
  const file = readdirSync(directory).find((name) =>
    /^(licen[cs]e|copying)/i.test(name),
  );

  if (file) return readFileSync(join(directory, file), "utf8").trim();
  if (license === "Apache-2.0") return apache;

  return `License: ${license ?? "unspecified"} (no license file in the package)`;
}

/**
 * Bundling drops the packages' own license files, so this collects them into
 * one notice for the bundle built from the `modules` paths. Returns the number
 * of packages it lists.
 */
export function writeThirdPartyNotices(file, bundle, modules) {
  const packages = [...new Set(modules.map(packageDirectory).filter(Boolean))];

  const notices = packages
    .map((directory) => {
      const manifest = JSON.parse(
        readFileSync(join(directory, "package.json"), "utf8"),
      );

      return {
        id: `${manifest.name}@${manifest.version}`,
        text: licenseText(directory, manifest.license),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id))
    .filter((notice, index, all) => notice.id !== all[index - 1]?.id);

  const sections = [
    `Third-party software bundled into ${bundle}.\nSubagent Platform is licensed under MIT. The components below retain their own terms.`,
  ];

  // Share only exact matches so package-specific notices stay intact.
  for (const { id, text } of notices) {
    const terms =
      text === apache ? "See Apache-2.0 at the end of this file." : text;

    sections.push(`${"=".repeat(72)}\n${id}\n${"=".repeat(72)}\n\n${terms}`);
  }

  if (notices.some(({ text }) => text === apache)) {
    sections.push(`Apache-2.0\n\n${apache}`);
  }

  writeFileSync(file, `${sections.join("\n\n")}\n`);

  return notices.length;
}
