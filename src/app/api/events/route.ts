import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { withErrorHandler } from "@/lib/api-utils";
import { createEvent, listEventsWithUserHolds } from "@/services/event-service";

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
