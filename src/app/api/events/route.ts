import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { createEvent, listEventsWithUserHolds, addEventCapacity } from "@/services/event-service";

export const GET = withErrorHandler(async () => {
  const user = await getCurrentUser();
  const events = await listEventsWithUserHolds(user?.userId ?? null);
  return NextResponse.json({ events });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const user = await requireAdmin();
  const body = await req.json().catch(() => null);

  const event = await createEvent({
    organizerId: user.userId,
    name: body?.name,
    totalCapacity: body?.totalCapacity,
    category: body?.category,
    eventDate: body?.eventDate,
    venue: body?.venue,
  });

  return NextResponse.json({ event }, { status: 201 });
});

export const PATCH = withErrorHandler(async (req: NextRequest) => {
  await requireAdmin();
  const body = await req.json().catch(() => null);
  const eventId = typeof body?.eventId === "string" ? body.eventId : "";
  const additionalSeats = Number(body?.additionalSeats);
  const event = await addEventCapacity(eventId, additionalSeats);
  return NextResponse.json({ event });
});
