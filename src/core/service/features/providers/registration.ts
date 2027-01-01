import type { Store } from "../tasks/storage/store.ts";
import type { Provider } from "./types.ts";

/** Why a task or setting can't use a provider the service doesn't run. */
export const unsupportedProvider = (id: string, available: Iterable<string>) =>
  `${id} is not a supported provider. Available ones are ${new Intl.ListFormat("en").format(available)}.`;

export interface ProviderRegistration {
  id: string;
  create: (store: Store, workers: string) => Provider;
}
