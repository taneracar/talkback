import "@testing-library/jest-dom/vitest";

// jsdom has no layout; stub the scroll API the message list uses.
Element.prototype.scrollTo ??= function () {};

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
afterEach(() => cleanup());
