export type UserDateTimePreferences = {
  locale?: string;
  timeZone?: string;
};

const options: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
};

/** Host preferences take precedence over the browser's locale and time zone. */
export function formatUserDateTime(
  timestamp: string,
  preferences: UserDateTimePreferences = {},
  formatOptions: Intl.DateTimeFormatOptions = {},
) {
  const date = new Date(timestamp);
  const dateOptions = { ...options, ...formatOptions };

  try {
    return date.toLocaleString(preferences.locale, {
      ...dateOptions,
      timeZone: preferences.timeZone,
    });
  } catch {
    // An unsupported host locale or zone must not prevent the chat from rendering.
    return date.toLocaleString(undefined, dateOptions);
  }
}

/** The calendar date in the reader's time zone. */
export function formatUserDate(
  timestamp: string,
  preferences?: UserDateTimePreferences,
) {
  return formatUserDateTime(timestamp, preferences, {
    hour: undefined,
    minute: undefined,
    second: undefined,
    timeZoneName: undefined,
  });
}

const clock = {
  day: undefined,
  month: undefined,
  year: undefined,
  timeZoneName: undefined,
};

/** The local time including seconds, without a date or zone label. */
export function formatUserTime(
  timestamp: string,
  preferences?: UserDateTimePreferences,
) {
  return formatUserDateTime(timestamp, preferences, clock);
}

/** Local date and time to the minute. */
export function formatShortDateTime(
  timestamp: string,
  preferences?: UserDateTimePreferences,
) {
  return formatUserDateTime(timestamp, preferences, {
    second: undefined,
    timeZoneName: undefined,
  });
}

/** Local time to the minute, optionally with the weekday. */
export function formatShortTime(
  timestamp: string,
  preferences?: UserDateTimePreferences,
  weekday?: "short",
) {
  return formatUserDateTime(timestamp, preferences, {
    ...clock,
    second: undefined,
    weekday,
  });
}
