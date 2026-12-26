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

  const picker = () =>
    screen.queryByRole("combobox", { name: "Project scope" });

  assertAbsent(picker());

  transport.tasks.push({
    ...task("linked", "/linked"),
    conversation_id: "chat",
    project: "/repo/b",
    pin_position: 1,
  });

  await act(() => controller.refresh());
  assertAbsent(picker());

  assert.ok(within(screen.getByRole("banner")).getByText("b"));

  const request = {
    ...task("request"),
    conversation_id: "chat",
    status: "waiting",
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
  const trigger = picker();
  assert.ok(trigger);
  await user.click(trigger);
  assert.equal((await screen.findAllByRole("option")).length, 3);
  assert.ok(screen.getByRole("option", { name: /Needs input.*\/repo\/a/ }));

  const search = await screen.findByRole("combobox", {
    name: "Search project scope",
  });

  await user.type(search, "/repo/b");
  await user.keyboard("{Enter}");

  await waitFor(() =>
    assert.equal(controller.getSnapshot().chatProject, "/repo/b"),
  );

  const badge = await screen.findByRole("button", {
    name: "Open the task that needs input in a",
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
  assert.equal(controller.getSnapshot().repository, "/repo/a");
});
