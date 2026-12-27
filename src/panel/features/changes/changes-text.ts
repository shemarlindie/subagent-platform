import type { ChangeScope } from "./types.ts";

export const SCOPES: { value: ChangeScope; label: string }[] = [
  { value: "task", label: "Whole task" },
  { value: "turn", label: "This turn" },
];
