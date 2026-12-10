import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDealPricingNote } from "./dealPricingNote.ts";
import {
  DEAL_INSTALLATION_NOTES_FIELD,
  INSTALLATION_NOTES_MAX_LENGTH,
  assignInstallationNotes,
  buildInstallationNotes,
  installationNotesForDeal,
} from "./installationNotes.ts";

const QUOTE_LINES = [
  { qty: 4, dims: `47"×23"`, film: "DR05" },
  { qty: 2, dims: `36"×48"`, film: "Ceramic 35 SR PS" },
  { qty: 1, width: 24, height: 24, film: "N1020" },
];

test("each window is quantity, size, and film code", () => {
  assert.equal(
    buildInstallationNotes(QUOTE_LINES),
    [
      "4 @ 47x23 DR05",
      "2 @ 36x48 Ceramic 35 SR PS",
      "1 @ 24x24 N1020",
    ].join("\n"),
  );
});

test("decimal sizes stay exact and a missing film is left off", () => {
  assert.equal(
    buildInstallationNotes([
      { qty: 1, dims: `47.5"×23.25"`, film: "DR 5 SR CDF - Dual Reflective" },
      { qty: 3, dims: `10"×12"`, film: "—" },
    ]),
    "1 @ 47.5x23.25 DR 5 SR CDF - Dual Reflective\n3 @ 10x12",
  );
});

test("a film code with a line break stays on one window line", () => {
  assert.equal(
    buildInstallationNotes([{ qty: 4, width: 47, height: 23, film: "DR05\nextra" }]),
    "4 @ 47x23 DR05 extra",
  );
});

test("truncation keeps whole lines inside the textarea limit", () => {
  const text = buildInstallationNotes([
    { qty: 4, width: 47, height: 23, film: "DR05" },
    { qty: 2, width: 30, height: 40, film: "N1020" },
    { qty: 1, width: 12, height: 12, film: "SCL" },
  ], 40);
  assert.equal(text, "4 @ 47x23 DR05\n2 @ 30x40 N1020\n…");
  assert.ok(text.length <= 40);

  const tighter = buildInstallationNotes([
    { qty: 4, width: 47, height: 23, film: "DR05" },
    { qty: 2, width: 30, height: 40, film: "N1020" },
  ], 20);
  assert.equal(tighter, "4 @ 47x23 DR05\n…");
  assert.equal(tighter.includes("N1020"), false);
});

test("a single line longer than the limit is cut and still fits", () => {
  const text = buildInstallationNotes([
    { qty: 4, width: 47, height: 23, film: "DR05-EXTRA-LONG-CODE" },
  ], 10);
  assert.ok(text.length <= 10);
  assert.ok(text.endsWith("…"));
});

test("the default limit is the Zoho small textarea maximum", () => {
  assert.equal(INSTALLATION_NOTES_MAX_LENGTH, 2000);
  const lines = Array.from({ length: 400 }, (_, index) => ({
    qty: 4,
    width: 47,
    height: 23,
    film: `DR${String(index).padStart(3, "0")}`,
  }));
  const text = buildInstallationNotes(lines);
  assert.ok(text.length <= INSTALLATION_NOTES_MAX_LENGTH);
  assert.ok(text.startsWith("4 @ 47x23 DR000\n"));
  assert.ok(text.endsWith("\n…"));
  assert.equal(text.includes("DR399"), false);
  const body = text.slice(0, text.lastIndexOf("\n"));
  for (const line of body.split("\n")) {
    assert.match(line, /^4 @ 47x23 DR\d{3}$/);
  }
});

test("the deal field is Installation Notes and blank text is omitted", () => {
  const record: { [key: string]: unknown } = {};
  assignInstallationNotes(record, buildInstallationNotes(QUOTE_LINES));
  assert.equal(
    record[DEAL_INSTALLATION_NOTES_FIELD],
    "4 @ 47x23 DR05\n2 @ 36x48 Ceramic 35 SR PS\n1 @ 24x24 N1020",
  );
  assert.equal(DEAL_INSTALLATION_NOTES_FIELD, "Installation_Notes");

  const empty: { [key: string]: unknown } = {};
  assignInstallationNotes(empty, "   ");
  assert.deepEqual(empty, {});
  assert.equal(installationNotesForDeal(null), null);
});

test("the pricing note keeps commission and drops window size and film", () => {
  const note = buildDealPricingNote({
    date: "12/10/2026",
    customer: "Ada Lovelace",
    address: "1 Film St",
    cityStateZip: "Denver CO 80202",
    phone: "303-555-0100",
    email: "ada@example.com",
    userName: "Amy",
    userLoc: "Denver",
    lines: [
      {
        desc: "Kitchen",
        dims: `47"×23"`,
        qty: 4,
        film: "DR05",
        brand: "Llumar",
        pg: 1,
        psf: 15.73,
        rollW: 36,
        actualSF: 30,
        chargedSF: 32,
        wastageSF: 2,
        lineTotal: 503.36,
      },
      {
        desc: "Bath",
        dims: `30"×40"`,
        qty: 2,
        film: "N1020",
        brand: "Vista",
        pg: 2,
        psf: 16.78,
        rollW: 48,
        actualSF: 16.67,
        chargedSF: 18,
        wastageSF: 1.33,
        lineTotal: 302.04,
      },
    ],
    totalActual: 46.67,
    totalCharged: 50,
    subtotal: 805.4,
    minAdj: 0,
    total: 805.4,
    chargedToClient: 900,
    difference: 94.6,
    baseCommission: 80.54,
    overUnderComm: 4.73,
    totalCommission: 85.27,
    commRate: 0.1,
    additionalCharges: [{ name: "Travel", description: "Travel (trip charge)", amount: 75 }],
    feePct: 4,
    feeAmount: 35.22,
    totalCost: 915.62,
    deposit: 200,
    balanceDue: 715.62,
  });

  assert.equal(note.includes("DR05"), false);
  assert.equal(note.includes("N1020"), false);
  assert.equal(note.includes("47"), false);
  assert.equal(note.includes("qty 4"), false);
  assert.equal(note.includes("Film:"), false);
  assert.match(note, /Kitchen:/);
  assert.match(note, /Bath:/);
  assert.match(note, /Line Total: \$503\.36/);
  assert.match(note, /Line Total: \$302\.04/);
  assert.match(note, /Customer: Ada Lovelace/);
  assert.match(note, /Travel: Travel \(trip charge\) — \$75\.00/);
  assert.match(note, /Total commission: \$85\.27/);
  assert.match(note, /Fee \(4%\): \+\$35\.22/);
});
