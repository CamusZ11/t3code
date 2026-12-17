import type { InfraCredentialsBridge, InfraList, InfraResult } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, utils } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { CredentialsPage } from "./CredentialsPage";
import "../../index.css";

const button = (name: string) => page.getByRole("button", { name, exact: true });
const ok = <T,>(value: T) => ({ ok: true as const, value });
const list: InfraList = {
  version: "original",
  rows: [
    {
      id: "one",
      category: "server",
      label: "Alpha",
      filledFields: ["name", "password", "address"],
    },
    { id: "two", category: "server", label: "Beta", filledFields: ["name"] },
  ],
};
function setup() {
  return {
    list: vi.fn<InfraCredentialsBridge["list"]>().mockResolvedValue(ok(list)),
    detail: vi
      .fn<InfraCredentialsBridge["detail"]>()
      .mockImplementation(async ({ id }) => ok({ name: id === "one" ? "Alpha" : "Beta" })),
    copy: vi.fn<InfraCredentialsBridge["copy"]>().mockResolvedValue(ok(null)),
    reveal: vi.fn<InfraCredentialsBridge["reveal"]>().mockResolvedValue(ok("private-value")),
    save: vi
      .fn<InfraCredentialsBridge["save"]>()
      .mockResolvedValue(ok({ version: "saved", rows: [] })),
    remove: vi
      .fn<InfraCredentialsBridge["remove"]>()
      .mockResolvedValue({ ok: false, error: "cancelled" }),
  };
}

it("keeps private values out of search, drafts and patches and expires each reveal", async () => {
  const bridge = setup();
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  await button("Search credentials").click();
  await screen.getByRole("searchbox").fill("private-value");
  await expect
    .element(screen.getByLabelText("Resource name · 1", { exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("searchbox").fill("alP");
  await screen.getByLabelText("Resource name · 1", { exact: true }).click();
  await expect.element(button("Show Password · 1")).toBeVisible();
  expect(bridge.reveal).not.toHaveBeenCalled();
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await button("Show Password · 1").click();
  await expect.element(screen.getByText("private-value")).toBeVisible();
  await button("Hide Password · 1").click();
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
  {
    using _timers = fakeTimers();
    await act(async () => {
      (button("Show Password · 1").element() as HTMLButtonElement).click();
    });
    await expect.element(screen.getByText("private-value")).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
  }
  await screen.getByLabelText("Resource name · 1", { exact: true }).fill("Updated");
  await button("Save").click();
  expect(bridge.save).toHaveBeenCalledWith({
    version: "original",
    id: "one",
    category: "server",
    patch: { name: "Updated" },
  });
});

it("drops late reveals after switching records and hides immediately on blur", async () => {
  const bridge = setup();
  await page.viewport(1100, 800);
  const late = Promise.withResolvers<InfraResult<string>>();
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await screen.getByLabelText("Resource name · 1", { exact: true }).click();
  await button("Show Password · 1").click();
  await expect.element(screen.getByText("private-value")).toBeVisible();
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
  });
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
  bridge.reveal.mockReturnValueOnce(late.promise);
  await button("Show Password · 1").click();
  await screen.getByLabelText("Resource name · 2", { exact: true }).click();
  await expect
    .element(screen.getByLabelText("Resource name · 2", { exact: true }))
    .toHaveValue("Beta");
  await act(async () => {
    late.resolve(ok("private-value"));
  });
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
});

it("retains existing fields when replacements are erased and blocks stale saves", async () => {
  const bridge = setup();
  await page.viewport(1100, 800);
  bridge.save
    .mockResolvedValueOnce({ ok: false, error: "cancelled" })
    .mockResolvedValueOnce({ ok: false, error: "conflict" });
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  await screen.getByLabelText("Resource name · 1", { exact: true }).click();

  const input = screen.getByLabelText("Password · 1", { exact: true });
  await expect.element(input).toHaveAttribute("type", "password");
  await input.fill("replacement");
  const address = screen.getByLabelText("Address · 1", { exact: true });
  await address.fill("replacement-address");
  await address.fill("");
  await expect.element(button("Clear Address · 1")).not.toBeInTheDocument();
  await button("Save").click();
  expect(bridge.save).toHaveBeenCalledWith({
    version: "original",
    id: "one",
    category: "server",
    patch: { password: "replacement" },
  });
  await expect.element(input).toHaveValue("replacement");
  await button("Save").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(button("Save")).toBeDisabled();
  await expect.element(screen.getByLabelText("Resource name · 2", { exact: true })).toBeDisabled();
  await expect.element(input).toHaveValue("replacement");
});

it("fails closed on unreadable data without rendering errors from the bridge", async () => {
  const bridge = setup();
  bridge.list.mockRejectedValueOnce(new Error("private-value"));
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByText(/private-value/)).not.toBeInTheDocument();
  await expect.element(button("Add credential")).not.toBeInTheDocument();
  await button("Retry").click();
  await screen.getByLabelText("Resource name · 1", { exact: true }).click();
  await button("Delete · 1").click();
  expect(bridge.remove).toHaveBeenCalledWith({ version: "original", id: "one" });
  await expect.element(button("Show Password · 1")).toBeVisible();
});

it("creates from a blank editor and blocks navigation until the draft is saved", async () => {
  const bridge = setup();
  await using screen = await render(
    <>
      <CredentialsPage bridge={bridge} />
      <ConfirmDialogHost />
    </>,
  );
  await button("Add credential").click();
  await expect.element(button("Save")).toBeDisabled();
  await screen.getByLabelText("Resource name · 3", { exact: true }).fill("Third");
  await screen.getByLabelText("Password · 3", { exact: true }).fill("ephemeral");
  void screen.router?.navigate({ href: "/skills" });
  const dialog = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
  await expect.element(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(screen.router?.state.location.pathname).toBe("/");
  await button("Save").click();
  expect(bridge.save).toHaveBeenCalledWith({
    version: "original",
    category: "server",
    patch: { serverType: "cloud", name: "Third", password: "ephemeral" },
  });
  await button("Add credential").click();
  await expect.element(screen.getByLabelText("Password · 1", { exact: true })).toHaveValue("");
});

it("treats redacted names as private and drops results arriving after expiry or navigation", async () => {
  const bridge = setup();
  bridge.list.mockResolvedValue(
    ok({
      version: "original",
      rows: [{ id: "redacted", category: "server", label: "", filledFields: ["name"] }],
    }),
  );
  bridge.detail.mockResolvedValue(ok({}));
  const late = Promise.withResolvers<InfraResult<string>>();
  bridge.reveal.mockReturnValueOnce(late.promise);
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);

  await expect.element(button("Show Resource name · 1")).toBeVisible();
  {
    using _timers = fakeTimers();
    await act(async () => {
      (button("Show Resource name · 1").element() as HTMLButtonElement).click();
    });
    await act(async () => {
      vi.advanceTimersByTime(31_000);
      late.resolve(ok("private-value"));
    });
  }
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
  await button("Show Resource name · 1").click();
  const output = screen.getByText("private-value").element();
  await screen.unmount();
  expect(output.textContent).toBe("");
});

it("numbers unnamed rows before filtering and saves multiline private fields", async () => {
  const bridge = setup();
  bridge.list.mockResolvedValue(
    ok({
      version: "original",
      rows: [
        { id: "corp", category: "feishuApp", label: "business", filledFields: ["appType"] },
        { id: "own", category: "feishuApp", label: "personal", filledFields: ["appType"] },
      ],
    }),
  );
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  await screen.getByRole("button", { name: /Applications/ }).click();
  await button("Search credentials").click();
  await screen.getByRole("searchbox").fill("personal");
  await expect.element(screen.getByLabelText("App type · 2", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: /Source documents/ }).click();
  await button("Add credential").click();
  await screen.getByLabelText("Path · 1", { exact: true }).fill("one\ntwo");
  await button("Save").click();
  expect(bridge.save).toHaveBeenCalledWith({
    version: "original",
    category: "sourceDocument",
    patch: { path: "one\ntwo" },
  });
});

it("keeps only one selectable secret visible and excludes its text from accessibility snapshots", async () => {
  const bridge = setup();
  bridge.reveal.mockImplementation(async ({ field }) => ok("private-" + field));
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await screen.getByLabelText("Resource name · 1", { exact: true }).click();
  await button("Show Password · 1").click();
  const secret = screen.getByText("private-password");
  await expect.element(secret).toBeVisible();
  const value = secret.element();
  const selection = window.getSelection()!;
  selection.selectAllChildren(value);
  expect(selection.toString()).toBe("private-password");
  expect(getComputedStyle(value).userSelect).toBe("text");
  const snapshot = () => utils.aria.renderAriaTree(utils.aria.generateAriaTree(screen.container));
  expect(snapshot()).toContain("Hide Password");
  expect(snapshot()).not.toContain("private-password");
  await expect.element(button("Hide Password · 1")).toHaveAttribute("aria-pressed", "true");
  await button("Show Address · 1").click();
  await expect.element(screen.getByText("private-address")).toBeVisible();
  expect(value.textContent).toBe("");
  expect(selection.toString()).not.toContain("private-password");
  expect(snapshot()).not.toContain("private-address");
  await expect.element(button("Show Password · 1")).toHaveAttribute("aria-pressed", "false");
});

it("copies only the requested stored field without revealing it and reports native failures honestly", async () => {
  const bridge = setup();
  const pending = Promise.withResolvers<InfraResult<null>>();
  bridge.copy
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error("private-failure"));
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  const copy = button("Copy Password · 1");
  await expect.element(copy).toHaveAttribute("data-credential-action", "copy");
  await expect.element(copy).toHaveAttribute("data-credential-id", "one");
  await expect.element(copy).toHaveAttribute("data-credential-field", "password");
  await copy.click();
  expect(bridge.copy).toHaveBeenCalledWith({ id: "one", version: "original", field: "password" });
  expect(bridge.reveal).not.toHaveBeenCalled();
  await expect.element(screen.getByText("Copied")).not.toBeInTheDocument();
  await act(async () => {
    pending.resolve(ok(null));
  });
  await expect.element(screen.getByRole("status")).toHaveTextContent("Copied");
  await button("Copy Address · 1").click();
  expect(bridge.copy).toHaveBeenLastCalledWith({
    id: "one",
    version: "original",
    field: "address",
  });
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Could not copy");
  await expect.element(screen.getByText("Copied")).not.toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("private-failure");
  expect(bridge.reveal).not.toHaveBeenCalled();
  expect(bridge.save).not.toHaveBeenCalled();
});

it("copies a displayed value without extending its 15-second lifetime and drops a pending reveal on blur", async () => {
  const bridge = setup();
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const show = button("Show Password · 1");
  await expect.element(show).toHaveAttribute("data-credential-action", "reveal");
  await expect.element(show).toHaveAttribute("data-credential-id", "one");
  await expect.element(show).toHaveAttribute("data-credential-field", "password");
  await show.click();
  await expect.element(screen.getByText("private-value")).toBeVisible();
  await button("Copy Password · 1").click();
  await expect.element(screen.getByText("private-value")).toBeVisible();
  expect(bridge.reveal).toHaveBeenCalledTimes(1);
  await button("Copy Address · 1").click();
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
  {
    using _timers = fakeTimers();
    await act(async () => {
      (show.element() as HTMLButtonElement).click();
    });
    await act(async () => {
      vi.advanceTimersByTime(12_000);
    });
    await act(async () => {
      (button("Copy Password · 1").element() as HTMLButtonElement).click();
    });
    await expect.element(screen.getByText("private-value")).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Copied")).not.toBeInTheDocument();
  }
  const pending = Promise.withResolvers<InfraResult<string>>();
  bridge.reveal.mockReturnValueOnce(pending.promise);
  await show.click();
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
    pending.resolve(ok("private-value"));
  });
  await expect.element(screen.getByText("private-value")).not.toBeInTheDocument();
});

it("keeps both controls in place when revealing or hiding a long, wrapped value", async () => {
  const bridge = setup();
  const value = "private-value-".repeat(6);
  bridge.reveal.mockResolvedValueOnce(ok(value));
  await page.viewport(1100, 800);
  await using screen = await render(<CredentialsPage bridge={bridge} />);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const show = button("Show Password · 1");
  const copy = button("Copy Password · 1");
  await expect.element(show).toBeVisible();
  await show.hover();
  const eyeBox = show.element().getBoundingClientRect();
  const copyBox = copy.element().getBoundingClientRect();
  expect(copyBox.right).toBeLessThanOrEqual(eyeBox.left);
  function checkPosition(eye: ReturnType<typeof button>) {
    expect(eye.element().getBoundingClientRect().left).toBeCloseTo(eyeBox.left, 0);
    expect(eye.element().getBoundingClientRect().top).toBeCloseTo(eyeBox.top, 0);
    expect(copy.element().getBoundingClientRect().left).toBeCloseTo(copyBox.left, 0);
    expect(copy.element().getBoundingClientRect().top).toBeCloseTo(copyBox.top, 0);
  }
  await show.click();
  const output = screen.getByText(value);
  await expect.element(output).toBeVisible();
  const bounds = output.element().getBoundingClientRect();
  expect(bounds.height).toBeGreaterThan(eyeBox.height * 2);
  expect(bounds.right).toBeLessThanOrEqual(copyBox.left);
  const hide = button("Hide Password · 1");
  checkPosition(hide);
  await hide.click();
  checkPosition(show);
  expect(bridge.copy).not.toHaveBeenCalled();
});
