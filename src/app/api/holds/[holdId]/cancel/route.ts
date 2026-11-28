import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withParamsErrorHandler } from "@/lib/api-utils";
import { ValidationError } from "@/lib/errors";
import { cancelHold } from "@/services/booking-service";

export const POST = withParamsErrorHandler(
  async (
    _req: NextRequest,
    ctx: { params: Promise<Record<string, string>> }
  ) => {
    const user = await requireUser();
    const { holdId } = await ctx.params;
    if (!holdId) throw new ValidationError("Hold ID is required.");

    const hold = await cancelHold(user.userId, holdId);
    return NextResponse.json({ hold });
  }
);
