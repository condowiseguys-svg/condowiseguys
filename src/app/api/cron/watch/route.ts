import { NextResponse } from "next/server";
import { checkStuckOrders } from "@/lib/ops/watchdog";

// Backup for the Trigger.dev "watch-orders" task: Vercel runs this once a day (vercel.json),
// so Brian still hears about stuck orders if Trigger.dev is down or at its billing limit.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await checkStuckOrders());
  } catch (e) {
    console.error("stuck-order check failed", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
