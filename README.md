# Talkback

A web interface for a personal voice-and-chat assistant, built around the moments where these interfaces usually feel untrustworthy: knowing when the assistant is listening, seeing progress while an action runs, and recovering clearly when the connection drops.

**Live demo:** https://talkback-coral.vercel.app (runs fully in the browser against a fake backend; open **Fault lab** in the sidebar to drop the connection and watch it recover)

![A reply streaming in, with an action card showing its steps live](docs/action-dark.png)

| Welcome | Light theme |
|---|---|
| ![Welcome screen with the presence orb and suggestions](docs/welcome-dark.png) | ![The same reply in the light theme](docs/action-light.png) |

## What it shows

- **Streaming replies over a typed API.** The client talks to an `AssistantService` defined in Protobuf ([`proto/talkback/v1/assistant.proto`](proto/talkback/v1/assistant.proto)) through ConnectRPC (list, get and create conversations, and `Chat`). `Chat` is a server-streaming RPC that sends text deltas, action progress and a final `ReplyDone`, each with a sequence number.
- **Reconnect and resume, without repeated text.** If the stream drops, the client retries with backoff and asks for events after the last sequence number it applied, using the same `request_id`, so the server continues the same reply instead of starting a new one. Replayed events are ignored. The retry budget resets whenever the stream makes progress, so a flaky connection that keeps delivering doesn't hit the limit. When the browser reports it's offline, the client waits for the `online` event instead of burning retries.
- **Conversation flow as a state machine.** XState models `idle → listening → streaming → reconnecting / offline → failed`. Retryable and non-retryable errors take different paths: `Unavailable` reconnects, `PermissionDenied` goes straight to a clear error with Retry and Dismiss. Stop keeps what already arrived and marks a running action as interrupted.
- **Actions in the reply.** A reply is an ordered list of parts (text, action, text), so the action card appears where the action happened, and text written after it appears below it. The card lists each step as it arrives (done, in progress, stopped), with a progress bar and the final summary.
- **Real voice, both ways, with no server or key.** Press the mic and talk: the words come from the browser's speech recognition (Web Speech API) and the level meter from the real microphone (`getUserMedia` + an `AnalyserNode`). A pause after you speak ends the turn and sends it, so there's no Send to press. Replies to spoken requests are read aloud with speech synthesis, **sentence by sentence while they stream**, including what an action did ("Done: added for tomorrow at 9:00 AM."). Talking, Stop, Esc or a new message cuts the voice off at once. A blocked mic or an unsupported browser gets a plain explanation and a one-click switch to the scripted demo.
- **Voice behind a small `VoiceStarter` interface**, in a full-screen native `<dialog>`: a large orb, the live transcript, and a waveform driven by the microphone level. The level changes about 60 times a second, so the orb and the waveform read it in their animation frame instead of through React state. The microphone and the scripted session implement the same interface; the sidebar switches between them.
- **A Three.js presence orb** with a custom shader and a soft glow. Each state has its own colour, which also tints the light behind the conversation (a registered CSS custom property, so it transitions). GSAP eases between states. It's lazy-loaded so the conversation renders first.
- **Streaming text that settles in.** New words fade in as they arrive; the finished reply is plain text.
- **A welcome screen** for an empty conversation, with suggestions that start a reply, and a New chat button.
- **Accessibility.** One polite live region announces state changes (never individual tokens), focus moves to Retry when a reply fails and back to the composer when it ends, Enter / Shift+Enter / Esc work as expected, there's a skip link, action progress uses `role="progressbar"` with a readable value, and small screens get the sidebar in a native `<dialog>`.
- **Reduced motion.** The system setting is followed by default and can be overridden in the UI. One Nano Store drives both the CSS (`data-motion` on `<html>`) and the JS animation: the orb renders one still frame per state, with no animation loop or tweens.
- **A fault lab** in the sidebar to drop the stream N times, slow events down, or force a non-retryable error.

## The conversation as a state machine

![State diagram: idle, listening and streaming are the normal path; reconnecting, offline and failed handle problems](docs/state-machine.svg)

The whole conversation flow is one XState machine ([`src/chat/chatMachine.ts`](src/chat/chatMachine.ts)). It's always in exactly one of six states, so impossible combinations, like listening and reconnecting at the same time, can't happen.

| State | What it means | What moves it on |
|---|---|---|
| `idle` | Waiting for the user | A sent message starts `streaming`; the mic starts `listening` |
| `listening` | The mic is open and the transcript is live | A pause sends the turn to `streaming`; cancel, a mic error or an empty turn goes back to `idle` |
| `streaming` | The reply is arriving, event by event | `ReplyDone` goes to `idle`; a dropped connection goes to `reconnecting`; a fatal error goes to `failed` |
| `reconnecting` | Waiting before the next try (400 ms, then 800 ms, then 1.6 s) | Back to `streaming` from the last event applied, or to `offline` if the browser has no network |
| `offline` | No network, so no retries are spent | The browser's `online` event goes back to `streaming` |
| `failed` | Not recoverable on its own | Retry goes back to `streaming`; Dismiss goes to `idle` |

Why it's built this way:

- **Late events are harmless.** `idle` doesn't handle stream events, so anything that arrives after Stop is ignored instead of overwriting newer state.
- **Errors take different paths.** `Unavailable` is worth retrying; `PermissionDenied` isn't, so it goes straight to `failed` with a clear message.
- **Retries are limited, but fair.** After 3 retries without progress the machine gives up. Any new event resets the count.
- **It can be tested without the UI.** The machine's tests run it directly against the fake server, with no components involved.

## Stack

React 19, TypeScript, Vite, Tailwind CSS 4, Geist, TanStack Router (code-based routes with loaders), TanStack Query, Nano Stores, XState 5, ConnectRPC + Protobuf (`buf` + `protoc-gen-es`), Three.js, GSAP, Vitest + Testing Library, Playwright + axe.

## What is simulated

The backend is an **in-browser fake** of the generated service (`src/server/fakeAssistant.ts`), served through `createRouterTransport`. The client code doesn't know it's a fake: pointing it at a real server is a one-line transport change in `src/api/client.ts`. Replies are scripted, not from a model.

Voice is **real, on the browser's own speech APIs**: speech recognition works in Chrome, Edge and Safari (Chrome and Edge send the audio to their speech service; Firefox has none, so it falls back to the scripted session), and replies are read with the system voices. There is no real-time audio transport (LiveKit / WebRTC) and no model: what you hear is the scripted reply. A LiveKit adapter would implement the same `VoiceStarter` interface from the local audio track and the agent's transcription events. Barge-in is by tap (talk, Stop or Esc), not by voice: the browser's synthesized speech doesn't go through the page's echo cancellation, so listening while it talks would hear itself.

## Running it

```bash
npm install
npm run dev          # http://localhost:5199
```

```bash
npm run gen          # buf lint + regenerate src/gen from the proto
npm test             # Vitest
npm run e2e          # Playwright, desktop Chrome + Pixel 7
```

## How it's tested

- **Vitest (40 tests).** The chat machine runs against the real fake server through a real Connect transport: streaming order, reconnect with resume (asserting `resume_after_seq` is 0, 4, 8 and the `request_id` stays the same), budget reset on progress, giving up and resuming on Retry, non-retryable errors, Stop with late events ignored, offline → online, and voice: the end of a turn submitting a voice request, mic errors and empty turns, the recognizer adapter against a fake `SpeechRecognition` (pause timing, single report, releasing the mic), and the speaker (sentence splitting while streaming, cancel on a new reply). Component tests cover Enter / Shift+Enter / Esc, the announcement, and focus moving to Retry and back.
- **Playwright (14 specs × desktop + Pixel 7).** The same flows in a real browser through the fault lab UI, the real voice path with the speech APIs stubbed (a pause sends the turn and the reply is spoken sentence by sentence; a blocked mic offers the scripted demo), a new chat started from a suggestion with its action steps, the WebGL orb, reduced motion (emulated system setting and the override), the skip link, and axe WCAG 2.2 AA checks in light and dark.
- **Mutation check.** 9 deliberate bugs were introduced by hand (dropping the sequence guard, retrying non-retryable errors, resuming from 0, a new request id per retry, no focus on Retry, Enter ignoring Shift, double-committing on the server, not interrupting running actions, not resetting the retry budget). The Vitest suite caught all 9.

Not done: no screen-reader pass with VoiceOver or NVDA, no Storybook yet, and voice barge-in is by tap only.
