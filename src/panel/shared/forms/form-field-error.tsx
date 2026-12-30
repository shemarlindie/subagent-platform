import { memo } from "react";

import {
  FormFieldFeedback,
  type FieldMessageProps,
} from "./form-field-feedback.tsx";

export const FormFieldError = memo(function FormFieldError(
  props: FieldMessageProps,
) {
  return <FormFieldFeedback {...props} kind="error" />;
});
