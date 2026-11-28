import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withParamsErrorHandler } from "@/lib/api-utils";
import { ValidationError } from "@/lib/errors";
import { cancelBooking } from "@/services/booking-service";

export const POST = withParamsErrorHandler(
  async (
    _req: NextRequest,
    ctx: { params: Promise<Record<string, string>> }
  ) => {
    const user = await requireUser();
    const { bookingId } = await ctx.params;
    if (!bookingId) throw new ValidationError("Booking ID is required.");

    const booking = await cancelBooking(user.userId, bookingId);
    return NextResponse.json({ booking });
  }
);
