import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withParamsErrorHandler } from "@/lib/api-utils";
import { ValidationError } from "@/lib/errors";
import { confirmHold } from "@/services/booking-service";

export const POST = withParamsErrorHandler(
  async (
    req: NextRequest,
    ctx: { params: Promise<Record<string, string>> }
  ) => {
    const user = await requireUser();
    const { holdId } = await ctx.params;
    if (!holdId) throw new ValidationError("Hold ID is required.");

    const idempotencyKey = req.headers.get("Idempotency-Key") ?? "";

    const { booking, created } = await confirmHold(
      user.userId,
      holdId,
      idempotencyKey
    );

    return NextResponse.json({ booking }, { status: created ? 201 : 200 });
  }
);
