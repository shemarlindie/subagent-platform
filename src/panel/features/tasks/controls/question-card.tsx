import type { ChangeEvent, KeyboardEvent } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";

import type {
  QuestionAnswers as Answers,
  Question,
} from "../../../app/state/types.ts";
import { Icon } from "../../../shared/components/icons/icons.tsx";

interface QuestionCardProps {
  question: Question;
  index: number;
  register: UseFormRegister<Answers>;
  setValue: UseFormSetValue<Answers>;
  custom?: boolean;
  onNext?: () => void;
  onUnskip: () => void;
}

export function QuestionCard({
  question,
  index,
  register,
  setValue,
  custom,
  onNext,
  onUnskip,
}: QuestionCardProps) {
  const id = `question-${index}`;
  const options = question.options ?? [];
  const multiple = Boolean(question.multiSelect);
  const presetField = register(`answers.${index}`);
  const customField = register(`custom.${index}`);

  // A single choice and a typed answer are alternatives. The fields have no
  // async validation, so RHF's change promise has nothing to report.
  const handlePresetChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!multiple) setValue(`custom.${index}`, "");
    onUnskip();
    void presetField.onChange(event);
  };

  const handleCustomChange = (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (event.target.value.trim()) {
      if (options.length && !multiple) setValue(`answers.${index}`, "");
      onUnskip();
    }

    void customField.onChange(event);
  };

  // Enter moves to the next card; on the last one it submits as usual.
  const handleOtherKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && onNext) {
      event.preventDefault();
      onNext();
    }
  };

  return (
    <div className="question-card" role="group" aria-labelledby={`${id}-text`}>
      <div className="stack-heading">
        <p id={`${id}-text`} className="stack-title">
          <Icon name="help" size={14} />
          {question.question}
        </p>
        {options.length > 0 && (
          <span className="stack-hint">
            {multiple ? "Choose any" : "Choose one"}
          </span>
        )}
      </div>
      {options.length ? (
        <div
          className="question-options"
          role={multiple ? undefined : "radiogroup"}
          aria-labelledby={`${id}-text`}
        >
          {options.map((option, choice) => (
            <label key={choice} className="question-option">
              <input
                type={multiple ? "checkbox" : "radio"}
                value={option.label}
                {...presetField}
                onChange={handlePresetChange}
              />
              <span className="question-option-text">
                <span className="question-option-label">{option.label}</span>{" "}
                {option.description && (
                  <span className="question-option-description">
                    {option.description}
                  </span>
                )}
              </span>
            </label>
          ))}
          <input
            className="question-other"
            type="text"
            aria-label="Write your own answer"
            placeholder="Other — write your own answer"
            data-filled={custom || undefined}
            {...customField}
            onChange={handleCustomChange}
            onKeyDown={handleOtherKeyDown}
          />
        </div>
      ) : (
        <textarea
          aria-labelledby={`${id}-text`}
          placeholder="Write your answer"
          {...customField}
          onChange={handleCustomChange}
        />
      )}
    </div>
  );
}
