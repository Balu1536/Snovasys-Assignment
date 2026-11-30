import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

/**
 * Landing page — always redirects:
 *  • Unauthenticated  → /login
 *  • ADMIN            → /ledger  (admin dashboard)
 *  • USER / others    → /events  (event catalog)
 */
export default async function HomePage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.role === "ADMIN") {
    redirect("/ledger");
  }

  redirect("/events");
}
