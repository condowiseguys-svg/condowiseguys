"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { finishProductUpload, startProductUpload } from "./actions";

/** Uploads straight from Brian's browser to private storage, so large files aren't limited by Vercel. */
export function FileUpload({ fileKey, accept, expectedType }: { fileKey: string; accept: string; expectedType: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    setStatus("Uploading…");
    try {
      const ext = accept.split(",")[0];
      if (!file.name.toLowerCase().endsWith(ext)) throw new Error(`Choose a ${ext} file.`);
      const ticket = await startProductUpload(fileKey);
      if ("error" in ticket) throw new Error(ticket.error);
      const res = await fetch(ticket.signedUrl, {
        method: "PUT",
        headers: { "content-type": expectedType, "x-upsert": "true" },
        body: file,
      });
      if (!res.ok) throw new Error(`Upload failed (${res.status}).`);
      await finishProductUpload();
      setStatus("Uploaded. Buyers get this file from now on.");
      router.refresh();
    } catch (err) {
      setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <input
        type="file"
        accept={accept}
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
          e.target.value = "";
        }}
        className="block w-full text-sm"
      />
      {status && <p className={`text-xs ${status.startsWith("Error") ? "text-red-700" : "text-slate-600"}`}>{status}</p>}
    </div>
  );
}
