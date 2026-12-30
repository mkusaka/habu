// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SearchGate } from "./search-gate";

afterEach(cleanup);

it.each([
  ["signed-out", "You need to sign in to use page search.", "/"],
  ["no-hatena", "Connect your Hatena account to use bookmark search.", "/settings"],
] as const)("explains the %s state and links onward", (gate, message, href) => {
  render(<SearchGate gate={gate} />);

  expect(screen.queryByText(message)).not.toBeNull();
  expect(screen.getByRole("link").getAttribute("href")).toBe(href);
});
