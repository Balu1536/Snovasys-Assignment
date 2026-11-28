import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { getUserHoldsAndBookings } from "@/services/booking-service";

export const GET = withErrorHandler(async () => {
  const user = await requireUser();
  const data = await getUserHoldsAndBookings(user.userId);
  return NextResponse.json(data);
});
