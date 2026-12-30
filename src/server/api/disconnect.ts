import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { hatenaTokens, users } from "@/db/schema";
import { defineHandler, getSession, sameOrigin } from "@/server/context";

export const POST = defineHandler(sameOrigin, async (c) => {
  const session = await getSession(c);

  if (!session?.user) {
    return c.redirect("/settings?error=not_authenticated", 303);
  }

  const db = getDb(c.env.DB);

  // Get user with hatenaToken relation
  const user = await db.query.users.findFirst({
    where: eq(users.id, session.user.id),
    with: { hatenaToken: true },
  });

  if (user?.hatenaToken) {
    // Delete Hatena tokens by hatenaId
    await db.delete(hatenaTokens).where(eq(hatenaTokens.hatenaId, user.hatenaToken.hatenaId));

    // Clear hatenaId from user
    await db
      .update(users)
      .set({ hatenaId: null, updatedAt: new Date() })
      .where(eq(users.id, session.user.id));
  }

  return c.redirect("/settings?success=hatena_disconnected", 303);
});
