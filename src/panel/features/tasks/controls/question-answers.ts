import type {
  QuestionAnswers as Answers,
  Question,
} from "../../../app/state/types.ts";

// The SDK has no per-question skip; an explicit answer tells Claude what happened.
export const SKIPPED_ANSWER =
  "(Skipped: the user has no preference; use your best judgment.)";

/** Single choices start blank and multiple choices start with no selections. */
export function emptyAnswers(questions: Question[]): Answers {
  return {
    answers: Object.fromEntries(
      questions.map((question, index) => [
        index,
        question.multiSelect ? [] : "",
      ]),
    ),
    custom: {},
  };
}

/** A typed answer replaces a single choice and follows multiple choices. */
export function answerFor(
  question: Question,
  index: number,
  { answers, custom }: Answers,
) {
  const preset = answers[index];
  const typed = custom[index]?.trim() ?? "";

  if (Array.isArray(preset)) {
    return [...preset, ...(typed ? [typed] : [])].join(", ");
  }

  return question.multiSelect ? typed : typed || (preset?.trim() ?? "");
}

/** Each question's text and its answer, in question order; empty when unanswered. */
export function questionAnswers(
  questions: Question[],
  skipped: ReadonlySet<number>,
  values: Answers,
) {
  return questions.map(
    (question, index) =>
      [
        question.question,
        skipped.has(index)
          ? SKIPPED_ANSWER
          : answerFor(question, index, values),
      ] as const,
  );
}
