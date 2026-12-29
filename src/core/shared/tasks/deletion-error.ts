import { taskDeletionReportSchema } from "./deletion-contract.generated.ts";

/** Older services and interrupted requests can lack a deletion report. */
export function deletedTaskIds(report: unknown) {
  return (
    taskDeletionReportSchema.safeParse(report).data?.deleted_task_ids ?? []
  );
}

/** Cleanup stopped after the service deleted these task records. */
export class PartialDeletionError extends Error {
  override name = "PartialDeletionError";
  constructor(
    message: string,
    readonly deletedTaskIds: string[],
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
