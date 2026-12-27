import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { pendingQuestions } from "../../../app/state/selectors.ts";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import type {
  QuestionAnswers as Answers,
  QuestionDraft,
  Task,
} from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { CardStack } from "../../../shared/components/card-stack/card-stack.tsx";
import { Icon } from "../../../shared/components/icons/icons.tsx";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import {
  answerFor,
  emptyAnswers,
  questionAnswers,
} from "./question-answers.ts";
import { QuestionCard } from "./question-card.tsx";

function submitLabel(busy: boolean, sending: boolean) {
  if (busy) return "Sending…";

  return sending ? "Respond" : "Next";
}

interface QuestionFormProps {
  task: Task;
  request: NonNullable<Task["pending_input"]>;
}

export function QuestionForm({ task, request: pending }: QuestionFormProps) {
  const controller = useController();
  const busy = useSnapshot((state) => state.busy);
  const questions = pendingQuestions(task);
  const request = pending.id;

  // Answers left unsent when this request was last on screen.
  const [draft, updateSession] = useSessionState(
    "question",
    request,
    (state) => state.draft,
  );

  const { register, control, setValue, getValues, handleSubmit } =
    useForm<Answers>({
      defaultValues: draft?.values ?? emptyAnswers(questions),
    });

  const [active, setActive] = useState(draft?.active ?? 0);
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState<string>();

  const [skipped, setSkipped] = useState<ReadonlySet<number>>(
    () => new Set(draft?.skipped),
  );

  const view = useRef({ active, skipped });
  const sent = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const focusAfterMove = useRef<"card" | "submit">(undefined);

  const progress = useWatch({
    control,
    compute: (values) =>
      questions.map((question, index) => ({
        answered: Boolean(answerFor(question, index, values)),
        custom: Boolean(values.custom[index]?.trim()),
      })),
  });

  const unanswered = progress.findIndex(
    (step, index) => !step.answered && !skipped.has(index),
  );

  const sending = active === questions.length - 1 || unanswered < 0;
  const isSkipped = skipped.has(active);

  const incompleteMessage =
    questions.length > 1
      ? "Answer each question before sending."
      : "Answer the question before sending.";

  const message = incomplete && unanswered >= 0 ? incompleteMessage : error;

  const show = (index: number) => {
    setIncomplete(false);
    setError(undefined);
    setActive(index);
  };

  // Moving cards can hide the focused control; restore focus once the new card is in front.
  useEffect(() => {
    const target = focusAfterMove.current;
    focusAfterMove.current = undefined;

    if (target === "submit") {
      submit.current?.focus();
    } else if (target === "card") {
      form.current
        ?.querySelector<HTMLElement>(
          ".stack-card[data-position=active] :is(input, textarea)",
        )
        ?.focus();
    }
  }, [active]);

  // Leaving the task unmounts the form; keep its unsent answers as a draft to restore.
  useEffect(() => {
    view.current = { active, skipped };
  });

  useEffect(
    () => () => {
      if (sent.current) return;

      const draft: QuestionDraft = {
        values: structuredClone(getValues()),
        skipped: [...view.current.skipped],
        active: view.current.active,
      };

      updateSession({ draft });
    },
    [updateSession, getValues],
  );

  const skip = () => {
    setValue(`answers.${active}`, questions[active]?.multiSelect ? [] : "");
    setValue(`custom.${active}`, "");
    setSkipped(new Set(skipped).add(active));
    if (active < questions.length - 1) show(active + 1);
  };

  const unskip = (index: number) => {
    if (!skipped.has(index)) return;
    const next = new Set(skipped);
    next.delete(index);
    setSkipped(next);
  };

  // Back disappears on the first card, so focus moves on to Next.
  const goBack = () => {
    if (active === 1) focusAfterMove.current = "submit";
    show(active - 1);
  };

  const goNext = () => {
    // Typing continues in the next card rather than the hidden one.
    focusAfterMove.current = "card";
    show(active + 1);
  };

  const respond = async (values: Answers) => {
    if (!sending) return show(active + 1);

    if (unanswered >= 0) {
      setActive(unanswered);
      setIncomplete(true);

      return;
    }

    // Set before sending: a successful answer can unmount the form before
    // the call returns, and an answered request must not leave a draft.
    sent.current = true;

    const failure = await controller.taskActions.answer(
      task,
      Object.fromEntries(questionAnswers(questions, skipped, values)),
    );

    sent.current = !failure;
    setError(failure);
  };

  return (
    <form
      ref={form}
      className="question-form"
      onSubmit={controller.handle(handleSubmit(respond))}
    >
      <CardStack
        label="Question"
        active={active}
        footer={
          <>
            <div className="question-actions">
              {isSkipped && (
                <span
                  role="status"
                  title="The worker will use its best judgment"
                >
                  Skipped
                </span>
              )}
              {/* One button toggles between Skip and Undo, so keyboard focus stays on it. */}
              <Button
                variant="text"
                underline={isSkipped}
                onClick={() => (isSkipped ? unskip(active) : skip())}
              >
                {isSkipped ? "Undo" : "Skip this question"}
              </Button>
              <div className="question-nav">
                {active > 0 && (
                  <Button className="card-action" onClick={goBack}>
                    Back
                  </Button>
                )}
                <Button
                  className="card-action"
                  ref={submit}
                  type="submit"
                  variant="primary"
                  disabled={busy}
                >
                  {submitLabel(busy, sending)}
                </Button>
              </div>
            </div>
            <Presence show={Boolean(message)}>
              <p className="form-error question-error" role="alert">
                {message}
              </p>
            </Presence>
          </>
        }
        steps={questions.map((question, index) => {
          const omitted = skipped.has(index);
          const answered = progress[index]?.answered;

          return (
            <button
              key={index}
              type="button"
              className="card-step"
              aria-current={index === active ? "step" : undefined}
              data-answered={answered || undefined}
              title={omitted ? "Skipped" : undefined}
              onClick={() => show(index)}
            >
              {question.header || `Question ${index + 1}`}
              {omitted && <Icon name="minus" size={8} />}
              {answered && <Icon name="check" size={8} />}
            </button>
          );
        })}
      >
        {questions.map((question, index) => (
          <QuestionCard
            key={index}
            question={question}
            index={index}
            register={register}
            setValue={setValue}
            custom={progress[index]?.custom}
            onNext={sending ? undefined : goNext}
            onUnskip={() => unskip(index)}
          />
        ))}
      </CardStack>
    </form>
  );
}
