import type {
  AboutInfo,
  ProviderAbout,
  RuntimeChoice,
} from "../../../../../core/shared/about/types.ts";
import {
  aboutDiagnostics,
  aboutSections,
} from "../../../../../panel/features/settings/about-details.ts";
import {
  runtimeNote,
  runtimeOptions,
  WINDOWS,
} from "../../../../../panel/features/settings/runtime-choice.ts";
import { Action } from "../../ui/action.tsx";
import { Choice } from "../../ui/choice.tsx";
import { CommandLine } from "../../ui/command-line.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { Box, Link, Text } from "../../ui/elements.ts";
import { FactRow } from "../../ui/facts.tsx";
import { Failure, Help, Loading } from "../../ui/feedback.tsx";
import { Labeled } from "../../ui/labeled.tsx";
import { Section } from "../../ui/section.tsx";
import { view } from "../../ui/view.ts";

const ATTEMPT = "page:about-attempt";
const INFO = "page:about-info";
const CHOSEN = "page:about-runtime-chosen";

/** The service's details, kept while they are read again. */
function aboutInfo() {
  const { controller, local } = view();
  const attempt = local.get(ATTEMPT, 0);

  const { value, error, loading } = local.load(`page:about:${attempt}`, () =>
    controller.tool<AboutInfo>("app_get_about", { refresh: attempt > 0 }),
  );

  if (value) local.hold(INFO, value);

  return {
    info: local.get<AboutInfo>(INFO),
    error,
    loading,
    read: () => local.set(ATTEMPT, attempt + 1),
  };
}

type CliProps = {
  version: string;
  cli: ProviderAbout;
  pending: boolean;
  error: string | undefined;
  onRecheck: () => void;
};

/** A provider's CLI version, which opens how to upgrade it. */
function Cli({ version, cli, pending, error, onRecheck }: CliProps) {
  const { cliName, readiness, recommended, upgrade, updateUrl } = cli;
  const tooOld = readiness.details.problem === "too_old";

  const status = tooOld
    ? "too old"
    : recommended?.behind && `${recommended.version} or later recommended`;

  return (
    <Disclosure
      id={`cli-${cliName}`}
      title={`${cliName} CLI`}
      quiet
      detail={[version, status].filter(Boolean).join(" · ")}
      content={() => (
        <Box flexDirection="column" gap="xs">
          {readiness.message && <Text>{readiness.message}</Text>}
          {upgrade?.command && (
            <CommandLine label="Upgrade" command={upgrade.command} />
          )}
          {upgrade && <Help>{upgrade.note}</Help>}
          {upgrade && updateUrl && (
            <Link href={updateUrl}>{cliName} update instructions</Link>
          )}
          {error && <Failure>Couldn't recheck the CLI. {error}</Failure>}
          <Box>
            <Action
              id={`recheck-${cliName}`}
              label={pending ? "Checking…" : "Recheck version"}
              disabled={pending}
              onPress={onRecheck}
            />
          </Box>
        </Box>
      )}
    />
  );
}

/** Where the plugin runs, with the choice for its next start. */
function Runtime({ distro }: { distro: string | undefined }) {
  const { controller, local } = view();

  const read = local.load("page:about-runtime", () =>
    controller.tool<RuntimeChoice>("app_get_runtime_choice"),
  );

  const choice = local.get<RuntimeChoice>(CHOSEN) ?? read.value;

  return (
    <Box flexDirection="column" gap="xs">
      <Choice
        label="Runs in"
        help={runtimeNote(choice, distro)}
        value={(choice ? choice.distro : distro) ?? WINDOWS}
        options={runtimeOptions(choice, distro)}
        onSelect={(value) =>
          controller.run(async () => {
            local.set(
              CHOSEN,
              await controller.tool<RuntimeChoice>("app_set_runtime_choice", {
                distro: value === WINDOWS ? null : value,
              }),
            );
          })
        }
      />
      {read.error && <Failure>{read.error}</Failure>}
    </Box>
  );
}

/** Versions and runtime details, read only while About shows. */
export function About() {
  const { controller, host, state } = view();
  const { info, error, loading, read } = aboutInfo();

  if (!info) {
    return loading ? (
      <Loading />
    ) : (
      <Box columnGap="sm" alignItems="center">
        <Failure>{error}</Failure>
        <Action id="about-retry" label="Retry" onPress={read} />
      </Box>
    );
  }

  const sections = aboutSections(info, state.host);

  return (
    <Box flexDirection="column" gap="lg">
      {sections.map(({ title, rows }) => (
        <Section title={title}>
          <Box flexDirection="column" gap="xs">
            {rows.map(({ label, value, cli, dataDirectory, runtime }) => {
              if (runtime) {
                return <Runtime distro={info.runtime.wsl_distro} />;
              }

              return cli ? (
                <Cli
                  version={value}
                  cli={cli}
                  pending={loading}
                  error={error}
                  onRecheck={read}
                />
              ) : (
                <FactRow label={label}>
                  <Text size="footnote">{value}</Text>
                  {dataDirectory && (
                    <Box paddingTop="xs">
                      <Action
                        id="open-data-directory"
                        label="Open"
                        onPress={() =>
                          controller.tool("app_open_data_directory")
                        }
                      />
                    </Box>
                  )}
                </FactRow>
              );
            })}
          </Box>
        </Section>
      ))}
      <Labeled
        label="Diagnostics"
        help="Version and runtime details for bug reports, including the data directory and CLI path."
      >
        <Action
          id="copy-diagnostics"
          label="Copy diagnostics"
          onPress={(surface) =>
            host.copy(
              aboutDiagnostics(
                "Subagent Platform for Claude Code",
                info,
                sections,
              ),
              surface,
            )
          }
        />
      </Labeled>
    </Box>
  );
}
