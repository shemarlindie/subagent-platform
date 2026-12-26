import * as z from "zod";

/** The settings source and effective limits the worker will use. */
export const projectScope = z.strictObject({
  source: z.string(),
  settings: z.boolean(),
  servers: z.boolean(),
  skills: z.boolean().optional(),
  home: z.string().optional(),
  trust: z.enum(["trusted", "untrusted"]).nullable().optional(),
  identity: z.string(),
  opening: z.string().optional(),
  exception: z.string().optional(),
  version: z.string().optional(),
});

export type ProjectScope = z.infer<typeof projectScope>;

/** One user decision, independent of tool permissions and generic input. */
export const projectReview = z.strictObject({
  id: z.string(),
  group: z.string(),
  kind: z.enum(["allow", "trust", "restricted", "worktree", "retry"]),
  provider: z.string(),
  repository: z.string(),
  source: z.string(),
  workspace: z.string().optional(),
  revision: z.string().optional(),
  home: z.string().optional(),
  trust: z.enum(["trusted", "untrusted"]).nullable().optional(),
  integrations: z.boolean().optional(),
  settings_off: z.boolean().optional(),
  offer_servers: z.boolean().optional(),
  filter: z.boolean().optional(),
  protections: z.boolean().optional(),
  saved: z.boolean().optional(),
  error: z.string().optional(),
});

export type ProjectReview = z.infer<typeof projectReview>;
