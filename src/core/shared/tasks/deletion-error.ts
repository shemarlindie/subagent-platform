import * as z from "zod";

const deletionReport = z.object({
  deleted_task_ids: z.array(z.string().min(1)),
});

/** Older services and interrupted requests can lack a deletion report. */
export function deletedTaskIds(report: unknown) {
  return deletionReport.safeParse(report).data?.deleted_task_ids ?? [];
}

/** Cleanup stopped after the service deleted these task records. */
export class PartialDeletionError extends Error {
  constructor(
    message: string,
    readonly deletedTaskIds: string[],
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
