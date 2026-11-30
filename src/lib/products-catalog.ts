// The guides and manuals sold on /guides (Brian, Nov 30 2026). Prices are in CAD, before GST if
// GST applies (see gstRegistered in site.ts). Set here, not in Stripe: Checkout is given the
// price each time. Safe to import from the browser: no secrets here.

export type ProductFileKey = "manual-pdf" | "council-pdf" | "logbook-pdf" | "logbook-xlsx";

/**
 * The files buyers download. Each is kept in the private "product-files" storage bucket under its
 * key; Brian uploads a new edition at /admin/products and every buyer gets it from then on.
 * Source files are in the project files (strata-maintenance-manual/, strata-council-guide/,
 * component-log-book/).
 */
export const productFiles: Record<
  ProductFileKey,
  { label: string; fileName: string; contentType: string; format: string; sourceHint: string }
> = {
  "manual-pdf": {
    label: "Strata Maintenance Manual",
    fileName: "Strata-Maintenance-Manual.pdf",
    contentType: "application/pdf",
    format: "PDF, 151 pages",
    sourceHint: "Premium Strata Maintenance Manual.pdf",
  },
  "council-pdf": {
    label: "Strata Council Guide",
    fileName: "Strata-Council-Guide.pdf",
    contentType: "application/pdf",
    format: "PDF, 54 pages",
    sourceHint: "Strata Council Guide.pdf",
  },
  "logbook-pdf": {
    label: "Component Replacement Log Book (to print)",
    fileName: "Component-Replacement-Log-Book.pdf",
    contentType: "application/pdf",
    format: "PDF, 41 pages, landscape",
    sourceHint: "Component Replacement Log Book.pdf",
  },
  "logbook-xlsx": {
    label: "Component Replacement Log Book (Excel)",
    fileName: "Component-Replacement-Log-Book.xlsx",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    format: "Excel workbook, fill in on screen",
    sourceHint: "Component Replacement Log Book.xlsx",
  },
};

export const PRODUCT_FILE_KEYS = Object.keys(productFiles) as ProductFileKey[];

export type Product = {
  id: string;
  name: string;
  priceCad: number;
  /** "strata": one strata corporation. "firm": every strata a property management firm manages. */
  licence: "strata" | "firm";
  files: ProductFileKey[];
  summary: string;
  points: string[];
  cover?: { src: string; width: number; height: number };
  highlight?: boolean;
};

export const products: Product[] = [
  {
    id: "manual",
    name: "Strata Maintenance Manual",
    priceCad: 99,
    licence: "strata",
    files: ["manual-pdf"],
    summary:
      "A 151-page maintenance manual for BC strata corporations: what to inspect, when, who is responsible, and how each component ties to your depreciation report.",
    points: [
      "Building envelope, roofs, balconies, windows, plumbing, mechanical, electrical, fire safety, elevators and site works",
      "Who repairs what under the Strata Property Act and standard bylaws",
      "Service lives for 125 common property components",
      "Inspection checklists and an annual maintenance calendar",
    ],
    cover: { src: "/guides/manual-cover.png", width: 371, height: 480 },
  },
  {
    id: "council",
    name: "Strata Council Guide",
    priceCad: 49,
    licence: "strata",
    files: ["council-pdf"],
    summary:
      "A 54-page guide to running a BC strata council well: duties, meetings, money, bylaws and the contingency reserve fund.",
    points: [
      "Council roles, conflicts of interest and the standard of care",
      "AGM and SGM timelines, notices, votes and minutes",
      "Budgets, the CRF, depreciation reports and special levies",
      "Bylaw enforcement step by step, with sample letters and forms",
    ],
    cover: { src: "/guides/council-cover.png", width: 371, height: 480 },
  },
  {
    id: "logbook",
    name: "Component Replacement Log Book",
    priceCad: 29,
    licence: "strata",
    files: ["logbook-pdf", "logbook-xlsx"],
    summary:
      "A permanent record of repairs, replacements, warranties and inspections for every common property component, organized the way your depreciation report is.",
    points: [
      "Excel workbook that works out when each component is next due",
      "Printable 41-page PDF version for the strata binder",
      "Work records, warranties, contractors and insurance events",
      "Uses the same component names as the maintenance manual",
    ],
    cover: { src: "/guides/logbook-cover.png", width: 480, height: 371 },
  },
  {
    id: "bundle",
    name: "Council Bundle: all three",
    priceCad: 149,
    licence: "strata",
    files: ["manual-pdf", "council-pdf", "logbook-pdf", "logbook-xlsx"],
    summary:
      "The Strata Maintenance Manual, the Strata Council Guide and the Component Replacement Log Book together, for one strata corporation.",
    points: [
      "All three products, PDF and Excel",
      "Save $28 on buying them separately",
      "Share with your council, strata manager and owners",
    ],
    highlight: true,
  },
  {
    id: "firm",
    name: "Property Management Firm Licence",
    priceCad: 499,
    licence: "firm",
    files: ["manual-pdf", "council-pdf", "logbook-pdf", "logbook-xlsx"],
    summary:
      "All three products, licensed for every strata corporation your property management firm manages.",
    points: [
      "Use with all the stratas your firm manages, now and while you manage them",
      "Share with each council and its owners",
      "One purchase per firm",
    ],
  },
];

/** The bundle is what Brian sends as a gift to his depreciation report clients. */
export const GIFT_PRODUCT_ID = "bundle";

export function findProduct(id: string) {
  return products.find((p) => p.id === id);
}

/** How long a download link works, and how many downloads it allows. */
export const DOWNLOAD_DAYS = 365;
export function downloadLimit(licence: "strata" | "firm") {
  return licence === "firm" ? 200 : 40;
}

/** The licence, in a few plain sentences. Shown before checkout and in the delivery email. */
export function licenceTerms(licence: "strata" | "firm") {
  return licence === "firm"
    ? [
        "This licence is for one property management firm. The firm may use these products, and share copies with the councils and owners of the strata corporations it manages, while it manages them.",
        "It may not be resold, published on a public website, or shared with other firms.",
      ]
    : [
        "One purchase is licensed to one strata corporation. You may share copies with that strata's council, strata manager and owners.",
        "It may not be resold, published on a public website, or shared with other strata corporations.",
      ];
}
