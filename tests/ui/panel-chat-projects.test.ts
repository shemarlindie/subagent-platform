// @vitest-environment jsdom
import {
  act,
  assert,
  assertAbsent,
  screen,
  setup,
  task,
  test,
  waitFor,
  within,
} from "./panel-test-support.ts";

test("chat projects follow the list across refreshes and reveal requests outside the filter", async (t) => {
  const { controller, transport, user } = await setup(
    t,
    (transport) => {
      transport.tasks = [];
      transport.projects.push({ repository: "/unused", kind: "repository" });
    },
    { conversation: "chat" },
  );

  const picker = { name: "Project scope" };

  assertAbsent(screen.queryByRole("combobox", picker));

  transport.tasks.push({
    ...task("linked", "/linked"),
    conversation_id: "chat",
    project: "/repo/b",
    pin_position: 1,
  });

  await act(() => controller.refresh());
  assertAbsent(screen.queryByRole("combobox", picker));

  within(screen.getByRole("banner")).getByText("b");

  const request = {
    ...task("request"),
    conversation_id: "chat",
    status: "waiting",
    unread: true,
    pending_input: {
      id: "request",
      kind: "permission",
      tool: "Edit",
      input: {},
    },
  } as const;

  transport.tasks.push(
    {
      ...task("archived", "/archived"),
      conversation_id: "chat",
      archived_at: "2026-01-01",
    },
    request,
  );

  await act(() => controller.refresh());
  await user.click(screen.getByRole("combobox", picker));
  assert.equal((await screen.findAllByRole("option")).length, 3);
  screen.getByRole("option", { name: /unread and needing input.*\/repo\/a/ });

  await user.click(screen.getByRole("option", { name: /\/repo\/b$/ }));

  const badge = await screen.findByRole("button", {
    name: /needs input in a$/,
  });

  assert.equal(badge.textContent, "1");

  transport.tasks.push({ ...request, id: "another", repository: "/repo/c" });
  await act(() => controller.refresh());
  assert.equal(badge.textContent, "2");

  assert.match(
    badge.getAttribute("aria-label") ?? "",
    /across 2 other projects/,
  );

  await user.click(badge);

  await waitFor(() =>
    assert.equal(controller.getSnapshot().selected, "request"),
  );

  assert.equal(controller.getSnapshot().chatProject, null);
});
