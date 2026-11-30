import type { ManifestEntry } from "@/lib/ops/records";
import type { PageText } from "./extract";

/**
 * All uploaded files are numbered as one package: page 1 is the first page of the first
 * file, and so on. Claude only ever sees and cites these package page numbers, and the
 * report turns them back into file + page when the buyer uploaded more than one file.
 */
export type PackagePage = PageText & { n: number };

export function numberPages(perDoc: PageText[][]): PackagePage[] {
  let n = 0;
  return perDoc.flat().map((p) => ({ ...p, n: ++n }));
}

/** A file name short enough for a table cell: no extension, at most about 28 characters. */
export function shortFileName(name: string) {
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (base.length <= 28) return base;
  const cut = base.slice(0, 28);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 12 ? cut.slice(0, sp) : cut).replace(/[\s,.;:-]+$/, "")}...`;
}

export type Citer = ((ns: number[], max?: number) => string) & {
  /** When the package has several files: which file bare page numbers refer to. */
  note: string | null;
};

/**
 * "p. 3, 12, 427-428". When the buyer uploaded several files, pages in the largest file are
 * cited by page alone and pages in the others carry a short file name ("REALTOR.ca listing
 * p. 1-2"); `note` says which file the bare page numbers belong to (shown in section 19).
 */
export function makeCiter(pages: PackagePage[], manifest: ManifestEntry[]): Citer {
  const byN = new Map(pages.map((p) => [p.n, p]));
  const multi = manifest.length > 1;
  const counts = new Map<number, number>();
  for (const p of pages) counts.set(p.doc, (counts.get(p.doc) ?? 0) + 1);
  const mainDoc = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const label = (doc: number) => (multi && doc !== mainDoc ? shortFileName(manifest[doc]?.file_name ?? `File ${doc + 1}`) : "");
  const one = (n: number) => {
    const p = byN.get(n);
    if (!p) return null;
    return { doc: p.doc, page: p.page };
  };
  /** `max` limits how many page ranges are listed before "and others". */
  const cite = (ns: number[], max = 4): string => {
    const valid = [...new Set(ns)].filter((n) => byN.has(n)).sort((a, b) => a - b);
    if (!valid.length) return "";
    // Collapse runs (12, 13, 14 -> 12-14) within the same file.
    const ranges: { doc: number; range: string }[] = [];
    let i = 0;
    while (i < valid.length) {
      const start = one(valid[i])!;
      let j = i;
      while (j + 1 < valid.length && valid[j + 1] === valid[j] + 1 && one(valid[j + 1])!.doc === start.doc) j++;
      const end = one(valid[j])!;
      ranges.push({ doc: start.doc, range: j > i ? `${start.page}-${end.page}` : `${start.page}` });
      i = j + 1;
    }
    const shown = ranges.slice(0, max);
    // One "p." per file: "p. 3, 12, 427-428; REALTOR.ca listing p. 1-2".
    const groups: { doc: number; ranges: string[] }[] = [];
    for (const r of shown) {
      const g = groups.find((x) => x.doc === r.doc);
      if (g) g.ranges.push(r.range);
      else groups.push({ doc: r.doc, ranges: [r.range] });
    }
    const text = groups.map((g) => [label(g.doc), `p. ${g.ranges.join(", ")}`].filter(Boolean).join(" ")).join("; ");
    return ranges.length > max ? `${text} and others` : text;
  };
  const note = multi
    ? `Page numbers without a file name refer to ${manifest[mainDoc]?.file_name ?? "the main file"}.`
    : null;
  return Object.assign(cite, { note });
}

/** Page text wrapped with its package page number, as Claude sees it. */
export function renderPages(pages: PackagePage[]) {
  return pages.map((p) => `<page n="${p.n}">\n${p.text}\n</page>`).join("\n");
}

/** First part of every page, for sorting the package into documents. */
export function renderIndex(pages: PackagePage[], chars = 450) {
  return pages
    .map((p) => {
      const t = p.text.replace(/\s+/g, " ").trim();
      return `[${p.n}] ${t.length > chars ? `${t.slice(0, chars)}…` : t}`;
    })
    .join("\n");
}
