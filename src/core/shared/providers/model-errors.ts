/** Guidance shared by startup validation and a failed provider turn. */
export const chooseModel = "Choose another model and try again.";
export const blockedModel = `Managed policy doesn't allow this model. ${chooseModel}`;

/** Keep the provider's explanation, including any account-specific restrictions. */
export function unavailableModel(model: string, details: string) {
  return [`${model} is unavailable. ${chooseModel}`, details]
    .filter(Boolean)
    .join(" ");
}
