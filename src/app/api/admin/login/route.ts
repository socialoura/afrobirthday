import { NextResponse } from "next/server";
import { compareStringsConstantTime, createAdminToken } from "@/lib/auth";

export const runtime = "nodejs";

const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function limited(ip: string) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry) return null;
  if (entry.resetAt <= now) {
    attempts.delete(ip);
    return null;
  }
  if (entry.count < MAX_ATTEMPTS) return null;
  return NextResponse.json(
    { error: "Too many attempts. Try again later." },
    { status: 429, headers: { "Retry-After": String(Math.ceil((entry.resetAt - now) / 1000)) } }
  );
}

function invalid(ip: string) {
  const entry = attempts.get(ip);
  if (entry) entry.count += 1;
  else attempts.set(ip, { count: 1, resetAt: Date.now() + WINDOW_MS });
  return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    request.headers.get("x-real-ip") ??
    "unknown";

  const blocked = limited(ip);
  if (blocked) return blocked;

  try {
    const body = await request.json().catch(() => null);
    // Recheck after awaiting the body: concurrent failures count too.
    const concurrentBlock = limited(ip);
    if (concurrentBlock) return concurrentBlock;
    const { username, password } = body ?? {};

    if (typeof username !== "string" || typeof password !== "string") {
      return invalid(ip);
    }

    const adminUsername = process.env.ADMIN_USERNAME;
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (!adminUsername || !adminPassword) {
      return NextResponse.json(
        { error: "Admin credentials not configured" },
        { status: 500 }
      );
    }

    const validUser = compareStringsConstantTime(username, adminUsername);
    const validPass = compareStringsConstantTime(password, adminPassword);

    if (!validUser || !validPass) {
      return invalid(ip);
    }

    const token = createAdminToken(username);
    return NextResponse.json({ token, success: true });
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}