import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/admin" className="font-semibold text-navy-900">
            Orders dashboard
          </Link>
          <div className="flex items-center gap-4">
            <Link href="/admin/products" className="text-sm text-slate-600 hover:underline">
              Guides
            </Link>
            <Link href="/admin/signature" className="text-sm text-slate-600 hover:underline">
              Signature
            </Link>
            <span className="text-xs text-slate-500">Times in Vancouver time</span>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</div>
    </div>
  );
}
