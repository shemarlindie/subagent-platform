import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import apacheLicense from "spdx-license-list/licenses/Apache-2.0.json" with { type: "json" };

const apache = apacheLicense.licenseText.trim();
const normalizeWhitespace = (text) => text.replace(/\s+/g, " ");
const normalizedApache = normalizeWhitespace(apache);
const divider = "=".repeat(72);

const packageDirectory = (path) =>
  path
    .replaceAll("\\", "/")
    .match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];

/** Share the SPDX text only when the package adds no terms or attribution. */
function licenseText(directory, license) {
  const file = readdirSync(directory).find((name) =>
    /^(licen[cs]e|copying)/i.test(name),
  );

  if (file) {
    const text = readFileSync(join(directory, file), "utf8").trim();

    return normalizeWhitespace(text) === normalizedApache ? apache : text;
  }

  // drizzle-orm declares Apache-2.0 but omits the license file from npm.
  if (license === "Apache-2.0") return apache;

  return `License: ${license ?? "unspecified"} (no license file in the package)`;
}

/** Write the bundle's notices and return the number of distinct package versions. */
export function writeThirdPartyNotices(file, bundle, modules) {
  const directories = new Set(modules.map(packageDirectory).filter(Boolean));
  const notices = new Map();

  for (const directory of directories) {
    const { name, version, license } = JSON.parse(
      readFileSync(join(directory, "package.json"), "utf8"),
    );

    const id = `${name}@${version}`;

    if (!notices.has(id)) notices.set(id, licenseText(directory, license));
  }

  const sections = [
    `Third-party software bundled into ${bundle}.\nSubagent Platform is licensed under MIT. The components below retain their own terms.`,
  ];

  const sorted = [...notices].sort(([a], [b]) => a.localeCompare(b));

  let includeApache = false;

  for (const [id, text] of sorted) {
    const isApache = text === apache;
    const terms = isApache ? "See Apache-2.0 below." : text;

    includeApache ||= isApache;
    sections.push(`${divider}\n${id}\n${divider}\n\n${terms}`);
  }

  if (includeApache) {
    sections.push(`${divider}\nShared license: Apache-2.0\n\n${apache}`);
  }

  writeFileSync(file, `${sections.join("\n\n")}\n`);

  return notices.size;
}
