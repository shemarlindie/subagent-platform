import * as z from "zod";

/** The checked server choice remains saved while either global switch is off. */
export interface ProjectApproval {
  provider: string;
  repository: string;
  servers: boolean;
  version: string;
}

export const approvalChange = z.strictObject({
  provider: z.string().min(1),
  repository: z.string().min(1),
  version: z.string().min(1),
  servers: z.boolean().nullable(),
});

export type ApprovalChange = z.infer<typeof approvalChange>;
