import { NextResponse } from "next/server";
import { createUploadToken, verifyAdminRequest } from "@/lib/auth";
import { getOrderById } from "@/lib/db";

export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.orderId !== "string" || !uuid.test(body.orderId)) {
    return NextResponse.json({ error: "Invalid order ID" }, { status: 400, headers });
  }
  try {
    const order = await getOrderById(body.orderId);
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404, headers });
    }
    if (
      order.status !== "paid" ||
      !["pending", "processing"].includes(order.order_status) ||
      order.final_video_url || order.final_video_sent_at
    ) {
      return NextResponse.json({ error: "Order not eligible" }, { status: 409, headers });
    }
    const token = createUploadToken(order.id);
    const path = `/admin/upload/${order.id}?t=${encodeURIComponent(token)}`;
    return NextResponse.json({ path }, { headers });
  } catch {
    return NextResponse.json({ error: "Upload link unavailable" }, { status: 500, headers });
  }
}
