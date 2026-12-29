import { memo } from "react";

import {
  FormFieldFeedback,
  type FieldMessageProps,
} from "./form-field-feedback.tsx";

export const FormFieldHint = memo(function FormFieldHint(
  props: FieldMessageProps,
) {
  return <FormFieldFeedback {...props} kind="hint" />;
});
