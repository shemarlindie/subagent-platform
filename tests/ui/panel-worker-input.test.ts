// @vitest-environment jsdom
import { expect } from "vitest";

import type { Question } from "../../src/panel/app/state/types.ts";
import {
  act,
  assert,
  assertAbsent,
  pasteText,
  screen,
  setup,
  setupInspector,
  SKIPPED_ANSWER,
  test,
  waitFor,
  type FakeTransport,
} from "./panel-test-support.ts";

function ask(transport: FakeTransport, questions: Question[]) {
  const [current] = transport.tasks;
  assert.ok(current);

  current.pending_input = {
    id: "request",
    tool: "AskUserQuestion",
    kind: "question",
    input: { questions },
  };
}

function submissions(transport: FakeTransport) {
  return transport.calls
    .filter((call) => call.name === "respond")
    .map((call) => call.args);
}

test("a custom answer replaces a single choice", async (t) => {
  const questions = [
    { question: "Which approach?", options: [{ label: "Preset" }] },
  ];

  const { transport, user } = await setupInspector(t, (transport) =>
    ask(transport, questions),
  );

  // Questions show their choices directly, without a notice or dialog.
  assertAbsent(screen.queryByRole("button", { name: /Claude has a question/ }));
  assertAbsent(screen.getByText("Which approach?").closest(".notice"));
  assertAbsent(screen.queryByRole("dialog"));
  assertAbsent(screen.queryByRole("textbox", { name: "Message" }));
  await user.click(screen.getByRole("button", { name: "Show composer" }));
  const collapse = screen.getByRole("button", { name: "Hide composer" });

  await user.click(collapse);
  assertAbsent(screen.queryByRole("textbox", { name: "Message" }));

  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Show composer" }),
  );

  await user.click(screen.getByRole("radio", { name: "Preset" }));

  await pasteText(
    user,
    screen.getByLabelText("Write your own answer"),
    "Custom approach",
  );

  assert.equal(
    screen.getByRole<HTMLInputElement>("radio", { name: "Preset" }).checked,
    false,
  );

  await user.click(screen.getByRole("button", { name: "Respond" }));

  await waitFor(() =>
    assert.deepEqual(submissions(transport), [
      {
        task_id: "one",
        request_id: "request",
        type: "question",
        answers: { "Which approach?": "Custom approach" },
      },
    ]),
  );
});

test("a question without options answers in a text box and shows send failures inline", async (t) => {
  const reply = Promise.withResolvers<void>();

  const { controller, transport, user } = await setup(t, (transport) => {
    ask(transport, [{ question: "Which branch?" }]);
    transport.handlers.respond = () => reply.promise;
  });

  await pasteText(
    user,
    screen.getByRole("textbox", { name: "Which branch?" }),
    "main",
  );

  await user.click(screen.getByRole("button", { name: "Respond" }));
  // Leaving during a failed send must keep the draft for a retry.
  act(() => controller.selection.back());

  await waitFor(() =>
    assertAbsent(screen.queryByRole("button", { name: "Respond" })),
  );

  await act(async () => reply.reject(new Error("Offline")));
  await act(() => controller.selection.select("one"));

  transport.handlers.respond = async () => {
    throw new Error("Input request is stale");
  };

  await user.click(await screen.findByRole("button", { name: "Respond" }));
  await screen.findByText("Input request is stale");
  delete transport.handlers.respond;
  await user.click(screen.getByRole("button", { name: "Respond" }));

  await waitFor(() => assert.equal(submissions(transport).length, 3));

  assert.deepEqual(submissions(transport)[2]?.answers, {
    "Which branch?": "main",
  });
});

test("unsent question answers survive switching tasks and clear once sent", async (t) => {
  const { controller, transport, user } = await setup(t, (transport) => {
    ask(transport, [
      {
        question: "Which checks?",
        header: "Checks",
        multiSelect: true,
        options: [{ label: "Types" }, { label: "Tests" }],
      },
      {
        question: "Which scope?",
        header: "Scope",
        options: [{ label: "All" }],
      },
      {
        question: "Which owner?",
        header: "Owner",
        options: [{ label: "Me" }],
      },
    ]);

    // Like the service, answering resolves the request, so the form unmounts.
    const original = transport.tool.bind(transport);

    transport.tool = async <T>(
      name: string,
      args: Record<string, unknown> = {},
    ): Promise<T> => {
      if (name === "respond") {
        const [answered] = transport.tasks;

        assert.ok(answered);
        transport.tasks[0] = { ...answered, pending_input: undefined };
      }

      return original<T>(name, args);
    };
  });

  await user.click(screen.getByRole("checkbox", { name: "Tests" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByText("Question 2 of 3");
  await user.click(screen.getByRole("button", { name: "Skip this question" }));

  await pasteText(
    user,
    screen.getByRole("textbox", { name: "Write your own answer" }),
    "Platform team",
  );

  act(() => controller.selection.back());

  await waitFor(() =>
    assertAbsent(screen.queryByRole("button", { name: "Respond" })),
  );

  await act(() => controller.selection.select("one"));
  await screen.findByText("Question 3 of 3");

  assert.equal(
    screen.getByRole<HTMLInputElement>("textbox", {
      name: "Write your own answer",
    }).value,
    "Platform team",
  );

  screen.getByRole("button", { name: "Scope", description: "Skipped" });

  await user.click(screen.getByRole("button", { name: "Checks" }));

  assert.equal(
    screen.getByRole<HTMLInputElement>("checkbox", { name: "Tests" }).checked,
    true,
  );

  await user.click(screen.getByRole("button", { name: "Respond" }));

  await waitFor(() =>
    expect(submissions(transport)[0]).toMatchObject({
      answers: {
        "Which checks?": "Tests",
        "Which scope?": SKIPPED_ANSWER,
        "Which owner?": "Platform team",
      },
    }),
  );

  await waitFor(() =>
    assertAbsent(screen.queryByRole("button", { name: "Respond" })),
  );

  assert.equal(controller.session.get("question", "request").draft, undefined);
});

test("keyboard focus follows the stacked question cards", async (t) => {
  const { user } = await setupInspector(t, (transport) => {
    ask(transport, [
      { question: "Which format?", options: [{ label: "YAML" }] },
      { question: "Which scope?", options: [{ label: "All" }] },
    ]);
  });

  // Enter in a typed answer moves on and continues in the next card.
  await user.type(
    screen.getByRole("textbox", { name: "Write your own answer" }),
    "TOML{Enter}",
  );

  assert.ok(screen.getByText("Question 2 of 2"));

  expect(document.activeElement).toBe(
    screen.getByRole("radio", { name: "All" }),
  );

  // Skip and Undo are one button, so focus stays put while it toggles.
  const toggle = screen.getByRole("button", { name: "Skip this question" });
  await user.click(toggle);
  assert.equal(toggle.textContent, "Undo");
  expect(document.activeElement).toBe(toggle);
  // Back disappears on the first card, so focus moves to the send button.
  await user.click(screen.getByRole("button", { name: "Back" }));

  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Respond" }),
  );
});

test("inline approval focuses the optional message and sends it with the decision", async (t) => {
  const { transport, user } = await setupInspector(t, (transport) => {
    const [task] = transport.tasks;
    assert.ok(task);

    task.pending_input = {
      id: "permission",
      tool: "Bash",
      kind: "permission",
      input: { command: "npm run typecheck", description: "Run the checks." },
    };
  });

  screen.getByRole("form", { name: "Permission request: Bash" });
  screen.getByText("npm run typecheck");

  await user.click(screen.getByRole("button", { name: "Add a message" }));

  const message = await screen.findByRole("textbox", {
    name: "Optional message to worker",
  });

  await waitFor(() => expect(document.activeElement).toBe(message));
  await user.keyboard("Run only the checks.");

  await user.click(
    screen.getByRole("button", { name: "Approve this request once" }),
  );

  await waitFor(() =>
    assert.deepEqual(submissions(transport)[0], {
      task_id: "one",
      type: "permission",
      request_id: "permission",
      approved: true,
      message: "Run only the checks.",
    }),
  );
});
