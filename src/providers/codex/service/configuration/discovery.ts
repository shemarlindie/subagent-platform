import { isAbsolute } from "node:path";

import { z } from "zod";

import { CachedRead } from "../../../../core/service/features/providers/cached-read.ts";
import type { CheckOptions } from "../../../../core/service/features/providers/cached-read.ts";
import { KeyedReads } from "../../../../core/service/features/providers/keyed-reads.ts";
import { signedOutReadiness } from "../../../../core/service/features/providers/signed-out.ts";
import type { PlanUsageGap } from "../../../../core/service/features/providers/types.ts";
import { LruCache } from "../../../../core/service/platform/lru-cache.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type {
  ProviderPolicy,
  ProviderReadiness,
} from "../../../../core/shared/providers/types.ts";
import { codexMetadata } from "../../shared/metadata.ts";
import { CodexPlanUsage } from "../reporting/plan-usage.ts";
import {
  NativeRequestError,
  type AppServerClient,
} from "../runtime/app-server-client.ts";
import { listEntries } from "../runtime/list-entries.ts";
import { CodexStartupError, withTaskServer } from "../runtime/task-server.ts";
import { CodexCli, minimum } from "./executable.ts";
import { launchSettings } from "./launch-settings.ts";
import { featureEntry } from "./managed-features.ts";
import { policySummary, readRequirements } from "./managed-policy.ts";
import { discoverModels } from "./model-catalog.ts";
import { projectTrust } from "./project-trust.ts";

interface Discovery {
  home?: string;
  policy?: ProviderPolicy;
  readiness: ProviderReadiness;
}

const accountResponse = z.object({
  account: z
    .object({
      type: z.string(),
      email: z.string().nullish(),
      workspaceName: z.string().nullish(),
      planType: z.string().nullish(),
    })
    .nullable(),
  /** False when the configured model provider uses its own credentials. */
  requiresOpenaiAuth: z.boolean().optional(),
  userId: z.string().nullish(),
  workspaceRouting: z.object({ chatgptAccountId: z.string() }).nullish(),
});

const dailyTokens = z.object({
  dailyUsageBuckets: z.array(
    z
      .object({ startDate: z.string(), tokens: z.number().nonnegative() })
      .transform(({ startDate: date, tokens }) => ({ date, tokens })),
  ),
});

function protocolMismatch(error: unknown) {
  return (
    error instanceof z.ZodError ||
    (error instanceof NativeRequestError &&
      (error.code === -32601 ||
        error.code === -32602 ||
        // Codex 0.172.0 reports unknown methods and invalid params this way.
        (error.code === -32600 &&
          error.message.startsWith("Invalid request:"))))
  );
}

function discoveryError(error: unknown) {
  if (protocolMismatch(error)) {
    return `The CLI does not support the required app-server protocol. Install Codex CLI ${minimum} or a compatible later version.`;
  }

  if (error instanceof NativeRequestError) {
    return "Codex could not complete the request. Check your sign-in and connection, then retry.";
  }

  return error instanceof Error ? error.message : "Codex discovery failed.";
}

export class CodexDiscovery {
  private cli: CodexCli;
  private accountRequest = 0;
  private accounts = new LruCache<string, { request: number; scope: string }>(
    32,
  );

  accountChanged?: (repository?: string) => void;
  private catalogs = new KeyedReads<Awaited<ReturnType<typeof discoverModels>>>(
    "provider.discovery_failed",
    5 * 60_000,
  );

  private policy = new CachedRead<{
    value: Discovery;
    needsRecheck?: boolean;
    retryable?: boolean;
  }>({
    ttl: (result) => (result.needsRecheck ? Infinity : 30_000),
    retryable: (result) => !!result.retryable,
  });

  constructor(
    private root: string,
    private env = process.env,
    platform = process.platform,
    arch = process.arch,
  ) {
    this.cli = new CodexCli(env, platform, arch);
  }

  /** A missing or incompatible installation has no quota to display. */
  async installation(options: CheckOptions) {
    const request = ++this.accountRequest;
    const status = await this.cli.status(options);

    if (
      !status.ready &&
      (!status.details.executable || status.details.problem === "too_old")
    ) {
      this.observeAccount(request, "no compatible CLI", "unavailable");
    }

    return status;
  }

  /** Folder trust and session management need only a compatible local CLI. */
  async localLaunch() {
    const status = await this.installation({ retryFailed: true });
    const path = status.details.executable;
    if (!status.ready || !path) throw new Error(status.message);

    return launchSettings(path, this.env);
  }

  /** A relative home belongs to the directory from which the CLI starts. */
  get relativeHome() {
    return !!this.env.CODEX_HOME && !isAbsolute(this.env.CODEX_HOME);
  }

  private discoveryCwd(workspace?: string) {
    return workspace && this.relativeHome ? workspace : this.root;
  }

  async read(
    options: CheckOptions = {},
    workspace?: string,
  ): Promise<Discovery> {
    const installation = await this.installation(options);
    const path = installation.details.executable;
    if (!installation.ready || !path) return { readiness: installation };

    const cwd = this.discoveryCwd(workspace);

    const result = await this.policy.get(
      () => this.probe(installation, path, cwd),
      options,
      [installation, cwd],
    );

    return result.value;
  }

  /** Task and catalog reads need the signed-in installation and its verified home. */
  async ready(workspace?: string, retryFailed = false) {
    const { readiness, home, policy } = await this.read(
      { retryFailed },
      workspace,
    );

    const { executable: path, version } = readiness.details;
    if (!readiness.ready || !path || !home) throw new Error(readiness.message);

    return { path, version, home, policy };
  }

  private async probe(
    installation: ProviderReadiness,
    path: string,
    cwd: string,
  ) {
    const timeout = "Codex discovery timed out. Check your connection.";

    const progress = { connected: false };

    const probe = withTaskServer(
      cwd,
      launchSettings(path, this.env),
      (client) => {
        progress.connected = true;

        return within(this.discover(client, installation, cwd), timeout, 8000);
      },
    );

    try {
      const value = await within(probe, timeout, 12_000);

      return { value, retryable: !value.readiness.ready };
    } catch (error) {
      const incompatible = protocolMismatch(error);

      const needsRecheck =
        (!progress.connected || incompatible) &&
        !(error instanceof CodexStartupError);

      const message =
        discoveryError(error) +
        (needsRecheck
          ? " Choose Settings > About > Recheck version to retry."
          : "");

      return {
        value: {
          readiness: { ready: false, details: installation.details, message },
        },
        needsRecheck,
        retryable: !incompatible,
      };
    }
  }

  async models(
    options: CheckOptions = {},
    workspace?: string,
    projectConfig = true,
  ) {
    return (await this.catalog(options, workspace, projectConfig)).models;
  }

  async catalog(
    options: CheckOptions,
    workspace?: string,
    projectConfig = true,
  ) {
    const { path, version, home, policy } = await this.ready(workspace);

    const key = JSON.stringify([
      path,
      version,
      home,
      workspace,
      projectConfig,
      policy?.default_model?.id,
      policy?.default_effort,
    ]);

    return this.catalogs.get(
      key,
      () => {
        const cwd = workspace ?? this.root;
        const launch = launchSettings(path, this.env);
        launch.discoveryHome = home;
        launch.args.push(...projectTrust(cwd, cwd, projectConfig));

        return withTaskServer(this.discoveryCwd(workspace), launch, (client) =>
          discoverModels(client, projectConfig ? workspace : undefined),
        ).catch((error: unknown) => {
          throw new Error(discoveryError(error), { cause: error });
        });
      },
      options,
    );
  }

  /** Lists every folder's models anew, as linked worktrees can inherit a folder's trust. */
  readonly clearModels = () => this.catalogs.clear();

  readonly planUsage = new CodexPlanUsage(() =>
    this.withConfigClient(async (client) => {
      const { scope, gap } = await this.readAccount(client);

      const limits = gap
        ? null
        : await client.request("account/rateLimits/read", {});

      return { scope, limits };
    }),
  );

  /** Codex refuses this read for an API key, which has no ChatGPT account. */
  accountActivity() {
    return this.withConfigClient(async (client) => {
      const { gap } = await this.readAccount(client);
      if (gap === "signed_out") return undefined;

      return dailyTokens.parse(await client.request("account/usage/read", {}))
        .dailyUsageBuckets;
    });
  }

  /** Readiness reads in the quota's Codex home can also discover an account change. */
  private async readAccount(client: AppServerClient, cwd = this.root) {
    const request = ++this.accountRequest;

    const { account, requiresOpenaiAuth, userId, workspaceRouting } =
      accountResponse.parse(
        await client.request("account/read", { refreshToken: false }),
      );

    const scope = JSON.stringify([
      account?.type,
      userId ?? account?.email,
      // Workspace names can repeat, so prefer the workspace ID.
      workspaceRouting?.chatgptAccountId ?? account?.workspaceName,
      account?.planType,
    ]);

    const signedOut = !account && requiresOpenaiAuth === true;
    const noPlan = signedOut ? "signed_out" : "no_limits";
    const gap = account?.type === "chatgpt" ? undefined : noPlan;
    this.observeAccount(request, scope, gap, cwd);

    return { scope, gap };
  }

  /** Keep a later account or installation observation if calls return out of order. */
  private observeAccount(
    request: number,
    scope: string,
    gap?: PlanUsageGap,
    cwd = this.root,
  ) {
    const previous = this.accounts.get(cwd);
    if (previous && request <= previous.request) return;
    this.accounts.set(cwd, { request, scope });

    if (previous && previous.scope !== scope) {
      this.clearModels();
      this.accountChanged?.(cwd === this.root ? undefined : cwd);
    }

    if (cwd === this.root) this.planUsage.followAccount(scope, gap);
  }

  async withConfigClient<T>(
    read: (client: AppServerClient) => Promise<T>,
    cwd = this.root,
  ) {
    return withTaskServer(cwd, await this.localLaunch(), read);
  }

  private async discover(
    client: AppServerClient,
    installation: ProviderReadiness,
    cwd: string,
  ): Promise<Discovery> {
    const { gap } = await this.readAccount(client, cwd);

    if (gap === "signed_out") {
      return {
        readiness: signedOutReadiness(
          installation,
          codexMetadata.signInCommand,
        ),
      };
    }

    z.object({
      data: z.array(z.object({ id: z.string(), allowed: z.boolean() })),
    }).parse(await client.request("permissionProfile/list", { limit: 1 }));

    const managed = await readRequirements(client);

    const features = Object.keys(managed?.featureRequirements ?? {}).length
      ? await within(
          listEntries(client, "experimentalFeature/list", featureEntry),
          "Codex feature discovery timed out.",
          1500,
        ).catch(() => undefined)
      : undefined;

    return {
      readiness: installation,
      policy: policySummary(managed, features),
      home: client.home,
    };
  }
}
