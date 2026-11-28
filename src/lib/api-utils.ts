import { NextRequest, NextResponse } from "next/server";
import { AppError } from "@/lib/errors";

/** Handler that takes only a request (routes without dynamic segments). */
type SimpleHandler = (req: NextRequest) => Promise<NextResponse>;

/** Handler that takes a request and route context (routes with dynamic segments). */
type ParamsHandler = (
  req: NextRequest,
  ctx: { params: Promise<Record<string, string>> }
) => Promise<NextResponse>;

function handleError(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.code, message: err.message },
      { status: err.status }
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json(
    { error: "INTERNAL_ERROR", message: "An unexpected error occurred." },
    { status: 500 }
  );
}

/**
 * Wraps an API route handler (no dynamic params) with centralized error handling.
 */
export function withErrorHandler(handler: SimpleHandler): SimpleHandler {
  return async (req) => {
    try {
      return await handler(req);
    } catch (err) {
      return handleError(err);
    }
  };
}

/**
 * Wraps an API route handler (with dynamic params) with centralized error handling.
 */
export function withParamsErrorHandler(handler: ParamsHandler): ParamsHandler {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      return handleError(err);
    }
  };
}
