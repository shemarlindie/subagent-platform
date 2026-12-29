export const chooseModel = "Choose another model and try again.";
export const blockedModel = `Managed policy doesn't allow this model. ${chooseModel}`;

export function unavailableModel(model: string, details: string) {
  return [`${model} is unavailable. ${chooseModel}`, details]
    .filter(Boolean)
    .join(" ");
}
