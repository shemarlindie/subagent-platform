import type {
  AboutInfo,
  ProviderAbout,
} from "../../../core/shared/about/types.ts";
import type { ProviderReadiness } from "../../../core/shared/providers/types.ts";
import type { Controller } from "../../app/state/controller.ts";
import {
  formatUserDateTime,
  type UserDateTimePreferences,
} from "../../shared/utils/user-date-time.ts";
import type { Worker } from "../providers/types.ts";
import { runtimeLabel } from "./runtime-choice.ts";

export const ABOUT_PRODUCT = {
  name: "Subagent Platform",
  description: "Build with Claude and Codex together.",
};

function workingTree(dirty?: boolean) {
  if (dirty === undefined) return "Unknown";

  return dirty ? "Uncommitted changes" : "Clean";
}

const SDK_LABELS: Record<string, string> = {
  "@anthropic-ai/claude-agent-sdk": "Claude Agent SDK",
  "@modelcontextprotocol/sdk": "MCP SDK",
  "@modelcontextprotocol/ext-apps": "MCP Apps SDK",
};

/**
 * `copy` replaces the displayed value in copied diagnostics. `cli` and
 * `dataDirectory` mark the rows that offer more than their value.
 */
type AboutRow = {
  label: string;
  value: string;
  copy?: string;
  cli?: ProviderAbout;
  dataDirectory?: true;
  /** Why the CLI needs attention, shown below the value. */
  problem?: ProviderReadiness;
};

type AboutSection = { title: string; rows: AboutRow[] };

/**
 * A provider's CLI version, status and location. A working CLI has its worker's
 * status, which counts sign-ins in the panel's project. Diagnostics copy why it
 * needs attention.
 */
function providerSection(cli: ProviderAbout, worker?: Worker): AboutSection {
  const { displayName, cliName, readiness, upgrade } = cli;
  const status = (readiness.ready && worker?.readiness) || readiness;
  const { version, minimum_version: minimum, executable } = readiness.details;

  return {
    title: displayName,
    rows: [
      { label: `${cliName} CLI`, value: version ?? "Unavailable", cli },
      {
        label: "CLI status",
        ...(status.ready
          ? { value: "Ready" }
          : {
              value: "Needs attention",
              copy: `Needs attention. ${status.message}`,
              problem: status,
            }),
      },
      ...(minimum ? [{ label: "Minimum CLI version", value: minimum }] : []),
      ...(upgrade
        ? [{ label: "Installation", value: upgrade.installation }]
        : []),
      ...(executable ? [{ label: "Executable", value: executable }] : []),
    ],
  };
}

/** Reads what About shows. A recheck also checks the project's workers again. */
export async function readAbout(controller: Controller, recheck: boolean) {
  const [info] = await Promise.all([
    // A previous release's service has no providers, only Claude fields.
    controller.tool<
      Omit<AboutInfo, "providers"> & Partial<Pick<AboutInfo, "providers">>
    >("app_get_about", { refresh: recheck }),
    recheck && controller.workerReads.refresh(true),
  ]);

  return { ...info, providers: info.providers ?? {} };
}

/** What About lists, by group. */
export function aboutSections(
  { build, runtime, installation, providers }: AboutInfo,
  workers: Worker[],
  preferences?: UserDateTimePreferences,
): AboutSection[] {
  const checkout = installation === "checkout";

  return [
    {
      title: "Plugin",
      rows: [
        { label: "Version", value: build.version },
        {
          label: "Built at",
          value: build.built_at
            ? formatUserDateTime(build.built_at, preferences)
            : "Not recorded",
          copy: build.built_at,
        },
        {
          label: "Installation",
          value: checkout
            ? "Local checkout"
            : "Packaged release (GitHub / npm)",
        },
        ...(checkout
          ? [
              { label: "Commit", value: build.commit ?? "Unavailable" },
              {
                label: "Working tree snapshot",
                value: workingTree(build.dirty),
              },
            ]
          : []),
      ],
    },
    ...Object.entries(providers).map(([id, cli]) =>
      providerSection(
        cli,
        workers.find(({ provider }) => provider === id),
      ),
    ),
    {
      title: "SDKs",
      rows: build.sdks.map(({ name, version }) => ({
        label: SDK_LABELS[name] ?? name,
        value: version,
      })),
    },
    {
      title: "Service runtime",
      rows: [
        ...(runtime.platform === "win32" || runtime.wsl_distro
          ? [
              {
                label: "Runs in",
                value: runtimeLabel(runtime.wsl_distro),
              },
            ]
          : []),
        { label: "Node.js", value: runtime.node },
        { label: "Platform", value: `${runtime.platform} · ${runtime.arch}` },
        {
          label: "Started by",
          value:
            runtime.launcher === "stdio" ? "Host plugin" : "Foreground process",
        },
        {
          label: "Data directory",
          value: runtime.data_directory,
          dataDirectory: true,
        },
      ],
    },
  ];
}

/** Every About row as text for bug reports. */
export function aboutDiagnostics(host: string, sections: AboutSection[]) {
  return [
    ABOUT_PRODUCT.name,
    `Host: ${host}`,
    ...sections.map(
      ({ title, rows }) =>
        `\n${title}\n${rows.map(({ label, value, copy }) => `${label}: ${copy ?? value}`).join("\n")}`,
    ),
  ].join("\n");
}
