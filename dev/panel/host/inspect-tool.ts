/** Keep local file contents out of the development inspector. */
export function inspectToolArgs(args: Record<string, unknown>) {
  return Array.isArray(args.attachments)
    ? {
        ...args,
        attachments: args.attachments.map((item) =>
          item?.source === "upload"
            ? { ...item, data: "[file contents omitted]" }
            : item,
        ),
      }
    : args;
}

export function inspectToolResult(name: string, result: unknown) {
  return name === "app_get_attachment" ||
    name === "app_get_visual" ||
    name === "app_get_viewed_image"
    ? "[file page omitted]"
    : result;
}
