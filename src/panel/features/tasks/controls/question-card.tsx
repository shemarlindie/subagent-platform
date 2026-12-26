import type { ChangeEvent, KeyboardEvent } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";

import type {
  QuestionAnswers as Answers,
  Question,
} from "../../../app/state/types.ts";

interface QuestionCardProps {
  question: Question;
  index: number;
  register: UseFormRegister<Answers>;
  setValue: UseFormSetValue<Answers>;
  custom: string;
  skipped: boolean;
  onNext?: () => void;
  onUnskip: () => void;
}

export function QuestionCard({
  question,
  index,
  register,
  setValue,
  custom,
  skipped,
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

  const handleOtherChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.value.trim()) {
      if (!multiple) setValue(`answers.${index}`, "");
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

  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    if (event.target.value.trim()) onUnskip();
    void customField.onChange(event);
  };

  return (
    <div
      className="question-card"
      data-skipped={skipped || undefined}
      role="group"
      aria-labelledby={`${id}-text`}
    >
      <div className="stack-heading">
        <p id={`${id}-text`} className="stack-title">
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
                <span className="question-option-label">{option.label}</span>
                {option.description && (
                  <span className="question-option-description">
                    {option.description}
                  </span>
                )}
              </span>
            </label>
          ))}
          <div
            className="question-option question-other"
            data-filled={Boolean(custom.trim()) || undefined}
          >
            <input
              type="text"
              aria-label="Write your own answer"
              placeholder="Other — write your own answer"
              {...customField}
              onChange={handleOtherChange}
              onKeyDown={handleOtherKeyDown}
            />
          </div>
        </div>
      ) : (
        <textarea
          aria-labelledby={`${id}-text`}
          placeholder="Write your answer"
          {...customField}
          onChange={handleTextChange}
        />
      )}
    </div>
  );
}
