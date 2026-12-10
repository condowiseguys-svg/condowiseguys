import { supabaseAdmin } from "@/lib/supabase/admin";
import { notifyAdmin } from "./notify";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

type WatchedOrder = {
  id: string;
  status: string;
  updated_at: string;
  processing_started_at: string | null;
  subject_removal_date: string | null;
  approved_report_id: string | null;
};

export type StuckAlert = { orderId: string; key: string; subject: string; lines: string[] };

/**
 * Orders where a client could be left waiting without anyone noticing. Failures already email
 * Brian the moment they happen (raiseIssue); this catches the silent cases: a run that never
 * started (Trigger.dev down or at its billing limit), a run that hung, an approved report that
 * was never emailed, a draft waiting a day for his check, and a subject removal date close by.
 * Each alert has a key, so the same problem is only emailed once.
 */
export function stuckAlerts(o: WatchedOrder, now = Date.now(), failureAlreadyReported = false): StuckAlert[] {
  const out: StuckAlert[] = [];
  const age = (t: string | null) => (t ? now - new Date(t).getTime() : 0);
  const fmtH = (ms: number) => `${Math.floor(ms / HOUR)} hours`;

  // A failed run has already emailed Brian (raiseIssue); don't send a second email for it.
  if (o.status === "processing" && !failureAlreadyReported) {
    // Nothing writes to the order between "sent for processing" and the run picking it up,
    // so updated_at is when it was queued (first submission or a re-run).
    if (!o.processing_started_at && age(o.updated_at) > HOUR) {
      out.push({
        orderId: o.id,
        key: `stuck:not-started:${o.id}:${o.updated_at}`,
        subject: "Report hasn't started",
        lines: [
          `The documents were queued ${fmtH(age(o.updated_at))} ago but the report writer hasn't picked them up.`,
          "Trigger.dev may be down or at its billing limit. Check the Trigger.dev dashboard, then press <strong>Re-run processing</strong> on the order.",
        ],
      });
    } else if (o.processing_started_at && age(o.processing_started_at) > 4 * HOUR) {
      out.push({
        orderId: o.id,
        key: `stuck:hung:${o.id}:${o.processing_started_at}`,
        subject: "Report looks stuck",
        lines: [
          `The report writer started ${fmtH(age(o.processing_started_at))} ago and hasn't finished. A normal run takes well under an hour.`,
          "Press <strong>Re-run processing</strong> on the order. If it happens again, check the Anthropic Console for a spend limit or low credit.",
        ],
      });
    }
  }
  if (o.status === "approved" && age(o.updated_at) > HOUR) {
    out.push({
      orderId: o.id,
      key: `stuck:not-delivered:${o.id}:${o.approved_report_id ?? o.updated_at}`,
      subject: "Approved report not delivered",
      lines: [
        `The report was approved ${fmtH(age(o.updated_at))} ago but the email to the client hasn't been confirmed.`,
        "Open the order and press <strong>Retry delivery</strong>.",
      ],
    });
  }
  if (o.status === "in_review" && age(o.updated_at) > DAY) {
    out.push({
      orderId: o.id,
      key: `stuck:review:${o.id}:${o.updated_at}`,
      subject: "Draft waiting for your check",
      lines: [`A draft report has been waiting for your check for ${Math.floor(age(o.updated_at) / DAY)} day(s).`],
    });
  }
  const open = !["delivered", "cancelled", "refunded", "pending_payment", "payment_failed"].includes(o.status);
  if (open && o.subject_removal_date) {
    const due = new Date(`${o.subject_removal_date}T23:59:59-08:00`).getTime();
    if (due - now < 2 * DAY) {
      out.push({
        orderId: o.id,
        key: `stuck:subjects:${o.id}:${o.subject_removal_date}`,
        subject: "Subject removal is close",
        lines: [`This client's subject removal date is ${o.subject_removal_date} and the report hasn't been delivered yet.`],
      });
    }
  }
  return out;
}

/** Looks at every open order and emails Brian about any that are stuck. Safe to run as often as needed. */
export async function checkStuckOrders(now = Date.now()) {
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .select("id, status, updated_at, processing_started_at, subject_removal_date, approved_report_id")
    .in("status", ["paid", "awaiting_documents", "processing", "in_review", "approved"])
    .limit(500);
  if (error) throw new Error(`Stuck-order check failed: ${error.message}`);
  const orders = (data ?? []) as WatchedOrder[];
  const { data: failed } = orders.length
    ? await supabaseAdmin()
        .from("order_issues")
        .select("order_id")
        .in("order_id", orders.map((o) => o.id))
        .eq("kind", "processing_failed")
        .is("resolved_at", null)
    : { data: [] as { order_id: string }[] };
  const reported = new Set((failed ?? []).map((f) => f.order_id));
  const alerts = orders.flatMap((o) => stuckAlerts(o, now, reported.has(o.id)));
  for (const a of alerts) {
    await notifyAdmin({ key: a.key, orderId: a.orderId, subject: a.subject, lines: a.lines });
  }
  return { checked: orders.length, alerts: alerts.map((a) => a.key) };
}
