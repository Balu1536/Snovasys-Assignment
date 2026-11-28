import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { ValidationError } from "@/lib/errors";
import { placeSeatHold } from "@/services/booking-service";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const user = await requireUser();
  const body = await req.json().catch(() => null);

  const eventId = typeof body?.eventId === "string" ? body.eventId : "";
  const seatCount =
    typeof body?.seatCount === "number" ? body.seatCount : Number(body?.seatCount);

  if (!eventId) throw new ValidationError("eventId is required.");

  const hold = await placeSeatHold(user.userId, eventId, seatCount);

  return NextResponse.json({ hold }, { status: 201 });
});
