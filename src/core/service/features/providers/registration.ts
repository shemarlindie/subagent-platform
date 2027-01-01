import type { Store } from "../tasks/storage/store.ts";
import type { Provider } from "./types.ts";

/** Why a task or setting can't use a provider the service doesn't run. */
export const providerUnavailable = (id: string) =>
  `The ${id} worker isn't available. Choose a different one.`;

export interface ProviderRegistration {
  id: string;
  create: (store: Store, workers: string) => Provider;
}
