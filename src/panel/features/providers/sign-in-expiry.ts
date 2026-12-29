import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import {
  formatUserDate,
  type UserDateTimePreferences,
} from "../../shared/utils/user-date-time.ts";
import type { Worker } from "./types.ts";

const DAY_MS = 86_400_000;

export const hiddenUntilKey = (provider: string) =>
  `dw_sign_in_expiry_hidden_until:${provider}`;

/** Dismissing a warning hides it for one day. */
export const dismissUntil = () => Date.now() + DAY_MS;

/** Both panels warn ten days before expiry and redraw when the warning changes. */
export function signInWarning(
  { provider, metadata, readiness }: Worker,
  hiddenUntil: number,
  host: UserDateTimePreferences,
) {
  const endsAt = readiness?.ready && readiness.credential_expires_at;
  if (!endsAt) return {};
  const expires = Date.parse(endsAt);
  const info = providerMetadata(provider, metadata);
  if (!Number.isFinite(expires) || !info?.signInCommand) return {};

  const now = Date.now();
  const show = Math.max(expires - 10 * DAY_MS, hiddenUntil);
  if (now < show) return { next: show };

  const ended = expires <= now;
  const name = info.displayName;

  return {
    next: ended ? undefined : expires,
    notice: {
      command: info.signInCommand,
      message: ended
        ? `${name} sign-in may have ended. If tasks are refused, run`
        : `${name} sign-in ends by ${formatUserDate(endsAt, host)}. Run`,
    },
  };
}
