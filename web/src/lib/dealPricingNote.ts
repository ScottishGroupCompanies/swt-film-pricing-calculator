/**
 * Pricing breakdown stored as a Zoho Note on the Deal.
 *
 * Window quantity, size, and film are not included. Those lines are written
 * to the Deal's Installation Notes field instead. Customer, pricing, fee,
 * and commission detail stays here.
 */

import { additionalChargeHeading } from "./additionalCharges.ts";
import { INSTALL_ONLY_RATE_PER_SQ_FT } from "./pricingData.ts";

export interface DealPricingNoteLine {
  desc: string;
  /** Accepted so callers can pass the quote line through. Not written. */
  dims?: string;
  qty?: number;
  film?: string;
  brand?: string;
  pg: number | null;
  psf: number | null;
  rollW: number;
  actualSF: number;
  chargedSF: number;
  wastageSF: number;
  lineTotal: number;
}

export interface DealPricingNoteInput {
  date: string;
  customer: string;
  address: string;
  cityStateZip?: string;
  phone?: string;
  email?: string;
  userName: string;
  userLoc: string;
  installOnly?: boolean;
  lines: DealPricingNoteLine[];
  totalActual: number;
  totalCharged: number;
  subtotal: number;
  minAdj: number;
  total: number;
  chargedToClient: number | null;
  difference: number;
  baseCommission: number | null;
  overUnderComm: number;
  totalCommission: number | null;
  commRate: number | null;
  discount?: number;
  bulkDiscount?: number;
  bulkDiscountLabel?: string;
  additionalCharges?: { name: string; description: string; amount: number }[];
  feePct?: number;
  feeAmount?: number;
  totalCost?: number;
  deposit?: number;
  balanceDue?: number;
}

export function buildDealPricingNote(data: DealPricingNoteInput): string {
  const lines = data.lines.map((l) =>
    `${l.desc}:
  Group ${l.pg} · ${l.psf != null ? "$" + l.psf.toFixed(2) + "/SF" : "—"}
  Roll: ${l.rollW}" | Actual: ${l.actualSF.toFixed(2)} SF | Charged: ${l.chargedSF.toFixed(2)} SF | Waste: ${l.wastageSF.toFixed(2)} SF
  Line Total: ${fmt$(l.lineTotal)}
`
  ).join("\n");

  const chargeLines = (data.additionalCharges || [])
    .filter((charge) => charge.amount !== 0)
    .map((charge) => `  ${additionalChargeHeading(charge)} — ${fmt$(charge.amount)}`)
    .join("\n");

  return `PRICING DETAIL — ${data.date}
${data.installOnly ? `INSTALL ONLY — customer supplies the film. Installation labor is $${INSTALL_ONLY_RATE_PER_SQ_FT.toFixed(2)} per exact square foot. No film material charge.\n` : ""}
Customer: ${data.customer}
Address: ${data.address}${data.cityStateZip ? `, ${data.cityStateZip}` : ""}
${data.phone ? `Phone: ${data.phone}\n` : ""}${data.email ? `Email: ${data.email}\n` : ""}User: ${data.userName} (${data.userLoc})

LINE ITEMS:
${lines}

SUMMARY:
  Actual SF: ${data.totalActual.toFixed(2)}
  Charged SF: ${data.totalCharged.toFixed(2)}
  Subtotal: ${fmt$(data.subtotal)}
${data.minAdj > 0 ? `  Min adjustment: +${fmt$(data.minAdj)}\n` : ""}  Film Total: ${fmt$(data.total)}
${data.chargedToClient != null ? `  Charged to client: ${fmt$(data.chargedToClient)}\n  Difference: ${fmt$(data.difference)}` : ""}

ADJUSTMENTS:
${data.installOnly ? "  Film material: $0.00\n" : ""}${data.bulkDiscount && data.bulkDiscount > 0 ? `  ${data.bulkDiscountLabel || "Bulk film discount"}: −${fmt$(data.bulkDiscount)}\n` : ""}${data.discount && data.discount > 0 ? `  Discount: −${fmt$(data.discount)}\n` : ""}${chargeLines ? `${chargeLines}\n` : ""}${data.feeAmount != null ? `  Fee (${data.feePct ?? 4}%): +${fmt$(data.feeAmount)}\n` : ""}  Total Cost: ${fmt$(data.totalCost ?? data.total)}
${data.deposit && data.deposit > 0 ? `  Deposit: −${fmt$(data.deposit)}\n  Balance Due: ${fmt$(data.balanceDue ?? data.totalCost ?? data.total)}` : ""}

COMMISSION:
${data.baseCommission != null ? `  Base: ${data.commRate != null ? (data.commRate * 100).toFixed(0) : "—"}% of ${fmt$(data.total)} = ${fmt$(data.baseCommission)}` : "  N/A"}
${data.overUnderComm > 0 ? `  Over/under: 5% of ${fmt$(data.difference)} = ${fmt$(data.overUnderComm)}` : ""}
${data.totalCommission != null ? `  Total commission: ${fmt$(data.totalCommission)}` : ""}`;
}

function fmt$(n: number | null | undefined): string {
  if (n == null) return "—";
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
