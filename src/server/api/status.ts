import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { defineHandler, getSession } from "@/server/context";

export const GET = defineHandler(async (c) => {
  try {
    // Get DB connection for auth
    const { env } = c;

    // Get current user session
    const session = await getSession(c);

    if (!session?.user) {
      return {
        authenticated: false,
        hasHatena: false,
      };
    }

    const db = getDb(env.DB);
    const user = await db.query.users.findFirst({
      where: eq(users.id, session.user.id),
    });

    return {
      authenticated: true,
      hasHatena: !!user?.hatenaId,
    };
  } catch (error) {
    console.error("Status check error:", error);
    return Response.json({ authenticated: false, hasHatena: false }, { status: 500 });
  }
});
