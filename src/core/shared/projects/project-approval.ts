import * as z from "zod";

/** The checked server choice remains saved while either global switch is off. */
export interface ProjectApproval {
  provider: string;
  repository: string;
  servers: boolean;
  version: string;
}

/** The saved switch stays visible when the provider pauses it. */
export interface ApprovalView extends ProjectApproval {
  paused?: "settings" | "servers";
}

export interface ApprovalTurn {
  task_id: string;
  title: string;
  turn: number;
}

export const approvalChange = z.strictObject({
  provider: z.string().min(1),
  repository: z.string().min(1),
  version: z.string().min(1),
  servers: z.boolean().nullable(),
});

export type ApprovalChange = z.infer<typeof approvalChange>;
