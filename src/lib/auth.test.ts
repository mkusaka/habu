import { expect, it } from "vitest";
import { createAuth } from "./auth";

it("Drizzle schema has every column Better Auth requires", async () => {
  const { checkSchema } = await createAuth({} as D1Database).$context;

  expect(checkSchema).toBeDefined();
  expect(await checkSchema?.()).toBeUndefined();
});
