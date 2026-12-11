import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
const presence = (page: Page) => page.getByTestId("presence");

/** Opens the panel that holds the fault lab and motion setting (sidebar on desktop, menu dialog on mobile). */
async function openPanel(page: Page) {
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) {
    await menu.click();
    return page.getByRole("dialog", { name: "Menu" });
  }
  return page.getByRole("complementary");
}

async function setFaults(page: Page, f: { drops?: number; delay?: number; fatal?: boolean }) {
  const panel = await openPanel(page);
  const lab = panel.locator("details");
  if ((await lab.getAttribute("open")) === null) await panel.getByText("Fault lab").click();
  if (f.drops !== undefined) await panel.getByLabel("Drops per reply").fill(String(f.drops));
  if (f.delay !== undefined) await panel.getByLabel("Event delay (ms)").fill(String(f.delay));
  if (f.fatal !== undefined) await panel.getByLabel("Fail with a non-retryable error").setChecked(f.fatal);
  if (await page.getByRole("dialog", { name: "Menu" }).isVisible()) await page.keyboard.press("Escape");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/weekend$/);
  await expect(page.getByTestId("msg-assistant").first()).toContainText("slow Saturday");
});

test("streams a reply with live action progress", async ({ page }) => {
  await composer(page).fill("Remind me to book a dentist appointment");
  await composer(page).press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();

  const bar = page.getByRole("progressbar", { name: "Setting a reminder" });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("aria-valuenow", "100");
  await expect(presence(page)).toHaveText("Ready");

  const reply = page.getByTestId("msg-assistant").last();
  await expect(reply).toContainText("Done: added for tomorrow at 9:00 AM.");
  await expect(reply).toContainText("Anything else you want me to handle?");
  await expect(page.getByRole("status")).toHaveText("Reply finished");
  await expect(composer(page)).toBeFocused();
});

test("recovers from dropped streams without repeating text", async ({ page }) => {
  await setFaults(page, { drops: 2, delay: 80 });
  await composer(page).fill("hello there");
  await composer(page).press("Enter");
  await expect(presence(page)).toContainText("Reconnecting");
  await expect(presence(page)).toHaveText("Ready", { timeout: 15_000 });

  const reply = page.getByTestId("msg-assistant").last();
  await expect(reply).toContainText('You said: "hello there".');
  const text = (await reply.textContent()) ?? "";
  expect(text.split("You said").length - 1).toBe(1);
  await expect(page.getByTestId("msg-ending")).toHaveCount(0);
});

test("non-retryable failure: focus goes to Retry, which finishes the reply once fixed", async ({ page }) => {
  await setFaults(page, { fatal: true });
  await composer(page).fill("hi");
  await composer(page).press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("can't answer on this account");
  await expect(page.getByRole("button", { name: "Retry" })).toBeFocused();

  await setFaults(page, { fatal: false });
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("msg-assistant").last()).toContainText('You said: "hi".');
});

test("Esc stops a reply and keeps what arrived", async ({ page }) => {
  await setFaults(page, { delay: 150 });
  await composer(page).fill("tell me a story");
  await composer(page).press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("You said");
  await composer(page).press("Escape");
  await expect(page.getByTestId("msg-ending")).toHaveText("You stopped this reply.");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
});

test("voice: transcript appears live and Send submits it", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("voice", "scripted"));
  await page.reload();
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(presence(page)).toHaveText("Listening");
  await expect(page.getByTestId("transcript")).toContainText("dentist", { timeout: 5000 });
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("msg-user").last()).toContainText("Remind me to call the dentist");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
});

test("reduced motion: follows the system setting and the user override", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  await expect(page.locator(".orb")).toHaveAttribute("data-motion", "reduced");

  const panel = await openPanel(page);
  await panel.getByLabel("Motion").selectOption("full");
  if (await page.getByRole("dialog", { name: "Menu" }).isVisible()) await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
  await expect(page.locator(".orb")).toHaveAttribute("data-motion", "full");
});

test("orb renders with WebGL and reflects state", async ({ page }) => {
  await expect(page.getByTestId("orb-canvas")).toBeVisible();
  await composer(page).fill("hi");
  await composer(page).press("Enter");
  await expect(page.locator(".orb")).toHaveAttribute("data-presence", /thinking|responding/);
  await expect(page.locator(".orb")).toHaveAttribute("data-presence", "idle");
});

test("conversation list updates after a reply", async ({ page }) => {
  await page.goto("/c/errands");
  await composer(page).fill("Pick up dry cleaning");
  await composer(page).press("Enter");
  await expect(presence(page)).toHaveText("Ready");
  const panel = await openPanel(page);
  await expect(panel.getByRole("link", { name: "Pick up dry cleaning" })).toBeVisible();
});

test("skip link moves focus to the composer", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation is checked on desktop");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to message box" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(composer(page)).toBeFocused();
});

for (const scheme of ["light", "dark"] as const) {
  test(`no axe violations (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await composer(page).fill("Remind me to water the plants");
    await composer(page).press("Enter");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}

test("new chat opens the welcome screen, and a suggestion runs an action with its steps", async ({ page }) => {
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "New chat" }).click();
  await expect(page).toHaveURL(/\/c\/c\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Good (morning|afternoon|evening)/);
  await expect(composer(page)).toBeFocused();

  await page.getByRole("button", { name: "Book dinner for two on Friday" }).click();
  const card = page.getByTestId("action-card");
  await expect(card).toHaveAttribute("data-status", "done");
  const steps = card.getByRole("list", { name: "Steps" }).getByRole("listitem");
  await expect(steps).toHaveCount(3);
  await expect(steps.first()).toContainText("Checking your calendar, done");
  await expect(card).toContainText("Done: booked for Friday at 7:30 PM.");
  await expect(presence(page)).toHaveText("Ready");
});

/**
 * Stands in for the browser's microphone, speech recognizer and speech
 * synthesis, so the real voice path runs headless: the recognizer "hears" a
 * phrase word by word, then goes quiet; spoken utterances are recorded.
 */
function fakeSpeechApis() {
  return ({ blocked }: { blocked: boolean }) => {
    localStorage.setItem("voice", "microphone");
    const w = window as unknown as Record<string, unknown>;
    w.__spoken = [];
    navigator.mediaDevices.getUserMedia = async () => {
      if (blocked) throw new DOMException("denied", "NotAllowedError");
      const ctx = new AudioContext();
      return ctx.createMediaStreamDestination().stream;
    };
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      timers: number[] = [];
      start() {
        const words = "Remind me to water the plants tonight".split(" ");
        words.forEach((_, i) => {
          this.timers.push(
            window.setTimeout(() => {
              const isFinal = i === words.length - 1;
              const result = Object.assign([{ transcript: words.slice(0, i + 1).join(" ") }], { isFinal });
              this.onresult?.({ results: [result] });
            }, 150 * (i + 1)),
          );
        });
      }
      abort() {
        this.timers.forEach(clearTimeout);
      }
    }
    w.webkitSpeechRecognition = FakeRecognition;
    w.SpeechRecognition = FakeRecognition;
    const spoken = w.__spoken as string[];
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [],
        cancel: () => {},
        speak: (u: SpeechSynthesisUtterance) => {
          spoken.push(u.text);
          setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 30);
        },
      },
    });
  };
}

test("voice (microphone): a pause ends the turn, and the reply is read aloud", async ({ page }) => {
  await page.addInitScript(fakeSpeechApis(), { blocked: false });
  await page.reload();
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByTestId("voice-panel")).toContainText("Pause when you're done");
  await expect(page.getByTestId("transcript")).toContainText("water the plants");
  // No Send click: the pause after the last word submits it.
  await expect(page.getByTestId("msg-user").last()).toContainText("Remind me to water the plants tonight", { timeout: 5000 });
  await expect(page.getByRole("progressbar").last()).toHaveAttribute("aria-valuenow", "100", { timeout: 8000 });
  await expect(page.getByRole("status")).toHaveText("Reply finished", { timeout: 8000 });
  const spoken = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
  expect(spoken.length).toBeGreaterThan(1);
  // Sentence by sentence, including what the action did.
  expect(spoken[0]).toBe("On it.");
  expect(spoken).toContain("Done: added for tomorrow at 9:00 AM.");
  expect(spoken.at(-1)).toBe("Anything else you want me to handle?");
});

test("voice (microphone): a blocked mic explains itself and offers the scripted demo", async ({ page }) => {
  await page.addInitScript(fakeSpeechApis(), { blocked: true });
  await page.reload();
  await page.getByRole("button", { name: "Talk" }).click();
  const notice = page.getByTestId("voice-error");
  await expect(notice).toContainText("Microphone access was blocked");
  await notice.getByRole("button", { name: "Use the scripted demo" }).click();
  await expect(page.getByTestId("transcript")).toContainText("dentist", { timeout: 5000 });
});
