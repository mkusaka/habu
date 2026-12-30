import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { getSession, type AppContext } from "@/server/context";

export async function getHatenaConnectionStatus(c: AppContext): Promise<boolean> {
  const session = await getSession(c);

  if (!session?.user) {
    return false;
  }

  const user = await getDb(c.env.DB).query.users.findFirst({
    where: eq(users.id, session.user.id),
  });

  return !!user?.hatenaId;
}
