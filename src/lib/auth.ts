import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { AuthError, ForbiddenError } from "./errors";

export const SESSION_COOKIE_NAME = "session_token";
const TOKEN_TTL = "7d";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export type UserRole = "USER" | "ADMIN";

export interface SessionUser {
  userId: string;
  email: string;
  fullName?: string;
  role?: UserRole;
  // avatarUrl is intentionally NOT stored in the JWT cookie.
  // Cookies have a 4 KB limit — storing a base64 data-URL would silently
  // break the cookie. avatarUrl is fetched from the DB in /api/auth/me.
}

function getJwtSecret(): Uint8Array {
  const secret =
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV !== "production"
      ? "saveslot-dev-only-jwt-secret-change-in-prod"
      : "");

  if (!secret) {
    throw new Error("JWT_SECRET environment variable must be set in production.");
  }

  return new TextEncoder().encode(secret);
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(
  plain: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export async function signSessionToken(payload: SessionUser): Promise<string> {
  return new SignJWT({
    email: payload.email,
    fullName: payload.fullName,
    role: payload.role ?? "USER",
    // avatarUrl is never encoded into the JWT — see SessionUser comment above.
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(getJwtSecret());
}

export async function verifySessionToken(
  token: string
): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (!payload.sub || typeof payload.email !== "string") {
      return null;
    }
    const role: UserRole = payload.role === "ADMIN" ? "ADMIN" : "USER";
    return {
      userId: payload.sub,
      email: payload.email,
      fullName:
        typeof payload.fullName === "string" ? payload.fullName : undefined,
      role,
      // avatarUrl is NOT in the JWT; callers must fetch from DB if needed.
    };
  } catch {
    return null;
  }
}

export function buildSessionCookieOptions(maxAge = COOKIE_MAX_AGE_SECONDS) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge,
  };
}

export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, buildSessionCookieOptions());
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", buildSessionCookieOptions(0));
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Critical security rule (G4): Downstream services only accept userId
 * from requireUser(), never from request bodies or URL params.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new AuthError("Authentication required");
  }
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") {
    throw new ForbiddenError("Admin access required.");
  }
  return user;
}
