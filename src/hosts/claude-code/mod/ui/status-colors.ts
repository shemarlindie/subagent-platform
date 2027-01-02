/** Graphical marks. The terminal uses the matching theme keys. */
export const STATUS_COLORS = {
  success: "light-dark(#3ea07f, #50c99b)",
  error: "light-dark(#cc6678, #f48c9c)",
  warning: "#e0a800",
  // The app's accent color, which SVG images can't read from its theme.
  suggestion: "light-dark(#1757ac, #6aabf1)",
};

/** The surface gives SVGs its text color. Fade that or a specific tone. */
export const faded = (percent: number, color = "currentColor") =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;
