import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { $faults } from "../stores/faults";
import { defaultFaults } from "../server/fakeAssistant";
import { ChatView } from "./ChatView";

function renderChat() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <ChatView conversationId="errands" initial={[]} />
    </QueryClientProvider>,
  );
}

describe("ChatView", () => {
  beforeEach(() => $faults.set({ ...defaultFaults, eventDelayMs: 20 }));
  afterEach(() => $faults.set({ ...defaultFaults }));

  it("Enter sends, Shift+Enter adds a line, and the reply is announced when finished", async () => {
    const user = userEvent.setup();
    renderChat();
    const box = screen.getByRole("textbox", { name: "Message" });
    await user.type(box, "first{Shift>}{Enter}{/Shift}second");
    expect(box).toHaveValue("first\nsecond");
    await user.type(box, "{Enter}");
    expect(box).toHaveValue("");
    expect(screen.getByTestId("msg-user")).toHaveTextContent("first second");
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Reply finished"), { timeout: 4000 });
    expect(box).toHaveFocus();
  });

  it("Esc stops a reply in progress", async () => {
    const user = userEvent.setup();
    renderChat();
    const box = screen.getByRole("textbox", { name: "Message" });
    await user.type(box, "tell me something{Enter}");
    await user.keyboard("{Escape}");
    expect(await screen.findByTestId("msg-ending")).toHaveTextContent("You stopped this reply.");
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("moves focus to Retry when a reply fails, and Dismiss returns to the composer", async () => {
    $faults.set({ ...defaultFaults, eventDelayMs: 0, fatal: true });
    const user = userEvent.setup();
    renderChat();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "hi{Enter}");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("can't answer on this account");
    expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus();
    await act(() => user.click(screen.getByRole("button", { name: "Dismiss" })));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });
});
