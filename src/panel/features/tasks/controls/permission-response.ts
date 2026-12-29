/** The chat card and the permission dialog answer the same pending request. */
export function permissionResponse(
  task_id: string,
  request_id: string,
  approved: boolean,
  message?: string,
) {
  return {
    type: "permission",
    task_id,
    request_id,
    approved,
    ...(message !== undefined && { message }),
  };
}
