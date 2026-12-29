import { unsupportedEffortWarning } from "../../../../../core/shared/settings/settings-document.ts";
import type { SettingsSearchMatch } from "../../../../../panel/features/settings/search/settings-search.ts";
import {
  fieldName,
  type ModelScope,
} from "../../../../../panel/features/settings/settings-layout.ts";
import { Choice } from "../../ui/choice.tsx";
import { Disclosure } from "../../ui/disclosure.tsx";
import { Box } from "../../ui/elements.ts";
import { Failure, Help, Warning } from "../../ui/feedback.tsx";
import { Field } from "../../ui/field.tsx";
import { Labeled } from "../../ui/labeled.tsx";
import { Section } from "../../ui/section.tsx";
import { view } from "../../ui/view.ts";
import { helpText } from "./setting-row.tsx";
import type { SettingsForm } from "./settings-form.ts";

/** A scope, and what a search found in it. */
type ScopeMatch = {
  scope: ModelScope;
  match?: SettingsSearchMatch | undefined;
};

type ModelScopeProps = { scope: ModelScope; form: SettingsForm };

/** A worker profile's own instructions, opened from below its model. */
function Instructions({
  scope,
  form,
  open,
}: ModelScopeProps & { open: boolean }) {
  const { instructions } = scope;
  if (!instructions) return null;
  const name = fieldName(instructions.path);
  const value = form.form[name] ?? "";

  return (
    <Disclosure
      // A search that matches the instructions opens them, apart from the
      // user's own choice outside the search.
      id={`setting-${name}${open ? "-found" : ""}`}
      title="Custom instructions"
      quiet
      detail={value.trim() ? "Set" : undefined}
      initiallyOpen={open}
      content={() => (
        <Box flexDirection="column" gap="xs">
          <Help>{helpText(instructions.help)}</Help>
          <Field
            id={`setting-${name}`}
            placeholder={`Instructions for ${scope.label}`}
            rows={4}
            {...form.field(name, instructions.maxLength)}
          />
        </Box>
      )}
    />
  );
}

/** Native Select reports a pick, but no open or dismiss event. Keep the displayed
 * lists until a pick or navigation, while warnings use the current policy. */
function menuChoices(scope: ModelScope) {
  const { local, state } = view();
  const access = state.folderTrustRevision;
  const key = "page:model-menu:" + scope.id;

  const next = {
    access,
    models: scope.model.options,
    efforts: scope.effort.options,
  };

  const held = local.get<typeof next>(key);

  if (held?.models && held.access === access) return held;
  local.hold(key, next);

  return next;
}

/** One scope's model and reasoning defaults. */
function ScopeRow({ scope, match, form }: ScopeMatch & { form: SettingsForm }) {
  const { model, effort } = scope;
  const { models, efforts } = menuChoices(scope);
  const modelName = fieldName(model.path);
  const effortName = fieldName(effort.path);
  const value = form.form[modelName] ?? "";

  const error = form.error(modelName);

  const warnings = [
    model.warning,
    effort.unsupported ? unsupportedEffortWarning : effort.warning,
  ];

  return (
    <Section title={scope.label}>
      {models ? (
        <Choice
          name={model.label}
          label="Model"
          help={model.footer}
          value={value}
          options={models.map(({ group, label, ...option }) => ({
            ...option,
            label: group ? `${group} · ${label}` : label,
          }))}
          onSelect={(next) => form.set(modelName, next)}
        />
      ) : (
        <Labeled label="Model" help={model.footer}>
          <Field
            id={`setting-${modelName}`}
            placeholder="Inherit"
            value={value}
            // The model can change the reasoning options and policy warnings.
            onInput={(text) => form.set(modelName, text)}
          />
        </Labeled>
      )}
      <Choice
        name={effort.label}
        label="Reasoning"
        value={form.form[effortName] ?? "default"}
        options={efforts}
        onSelect={(next) => form.set(effortName, next)}
      />
      {model.hint && !model.warning && <Help>{model.hint}</Help>}
      {match?.explanation && <Help>{match.explanation}</Help>}
      {warnings.map((warning) => warning && <Warning>{warning}</Warning>)}
      {error && <Failure>{error}</Failure>}
      <Instructions
        scope={scope}
        form={form}
        open={Boolean(match?.expandInstructions)}
      />
    </Section>
  );
}

/** Model and reasoning defaults, one block for each scope. */
export const ModelScopes = ({
  scopes,
  form,
}: {
  scopes: ScopeMatch[];
  form: SettingsForm;
}) => (
  <Box flexDirection="column" gap="md">
    {scopes.map((entry) => (
      <ScopeRow {...entry} form={form} />
    ))}
  </Box>
);
