/**
 * Deal create payload for Zoho CRM.
 *
 * Live Deals field metadata (GET /crm/v2/settings/fields?module=Deals) and
 * the Standard layout:
 * - Installation_State is a picklist of full state names. "CO" is rejected
 *   with INVALID_DATA. Display and actual values are the same ("Colorado").
 * - Type display values Residential and Commercial are what existing deals
 *   store. The picklist actual values (Supplier, Vendor) are the old names.
 * - Stage display values are Discovery, DNQ, Proposal, Closed Won, Closed Lost.
 * - Deal_Name is 120 characters. Other single-line text is 255.
 *   Description is a large textarea (32000).
 * - Amount is a currency (json double), at most 16 characters. A raw float
 *   such as 1234.5678901234567 is INVALID_DATA, so it is rounded to cents.
 * - Closing_Date must be YYYY-MM-DD when it is sent.
 * - Contact_Name, Account_Name, and Owner are lookups: { id } with a
 *   numeric id. An empty id is omitted.
 */

import { stageValueToSend } from "../config/reps.ts";
import { parseCityStateZip } from "./address.ts";
import { resolveOpportunityStage } from "./opportunityStage.ts";
import { roundCurrency } from "./zohoNumbers.ts";

export const DEAL_NAME_MAX_LENGTH = 120;
export const DEAL_SINGLE_LINE_MAX_LENGTH = 255;
export const DEAL_DESCRIPTION_MAX_LENGTH = 32000;
/** Installation_Notes is a small textarea. Confirmed length 2000. */
export const DEAL_INSTALLATION_NOTES_MAX_LENGTH = 2000;

/** Installation_State picklist, excluding "-None-". No District of Columbia. */
const INSTALLATION_STATE_BY_ABBR: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
  MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina",
  ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const INSTALLATION_STATE_NAMES = new Map(
  Object.values(INSTALLATION_STATE_BY_ABBR).map((name) => [name.toLowerCase(), name]),
);

/** Full names, in picklist order. The quote form's State dropdown uses this list. */
export const INSTALLATION_STATES: readonly string[] = Object.values(INSTALLATION_STATE_BY_ABBR);

/** Denver-area default for a new quote. */
export const DEFAULT_INSTALLATION_STATE = "Colorado";

const ABBR_BY_STATE_NAME = new Map(
  Object.entries(INSTALLATION_STATE_BY_ABBR).map(([abbr, name]) => [name, abbr]),
);

export interface DealRecordInput {
  dealName: string;
  contactId?: string | null;
  accountId?: string | null;
  amount: unknown;
  stage?: string;
  description?: string;
  ownerZohoUserId?: string | null;
  jobType?: string | null;
  installationStreet?: string | null;
  installationCity?: string | null;
  installationState?: string | null;
  installationZip?: string | null;
  /** Quote date. Stored only when it becomes a real YYYY-MM-DD. */
  closingDate?: string | null;
  now?: Date;
  /**
   * Optional Installation_Notes. Blank text is omitted. Open PR #19 builds
   * the film-size text and can pass it here. This payload does not invent
   * that text.
   */
  installationNotes?: string | null;
}

export interface CrmWriteRow {
  code?: string;
  message?: string;
  status?: string;
  details?: unknown;
}

/** Full state name from the Installation_State picklist, or nothing. */
export function installationStateForDeal(value?: string | null): string | undefined {
  const raw = (value ?? "").replace(/\s+/g, " ").trim();
  if (!raw || raw === "-None-") return undefined;
  const fromAbbr = INSTALLATION_STATE_BY_ABBR[raw.toUpperCase()];
  if (fromAbbr) return fromAbbr;
  return INSTALLATION_STATE_NAMES.get(raw.toLowerCase());
}

/** Two-letter code for opportunity names and Zoho Books. Full names and abbreviations both work. */
export function stateAbbreviation(value?: string | null): string {
  const full = installationStateForDeal(value);
  if (!full) return "";
  return ABBR_BY_STATE_NAME.get(full) || "";
}

/** Digits only, at most five. The quote ZIP field uses this. */
export function zipDigits(value?: string | null): string {
  return (value ?? "").replace(/\D/g, "").slice(0, 5);
}

/**
 * Older drafts and Zoho search results still arrive as one "City, ST ZIP"
 * string, sometimes with a two-letter state. Split that and turn the
 * abbreviation into the picklist's full name.
 */
export function placeFromLegacyCityStateZip(value?: string | null): { city: string; state: string; zip: string } {
  const parsed = parseCityStateZip(value);
  return {
    city: parsed.city,
    state: installationStateForDeal(parsed.state) || "",
    zip: parsed.zip,
  };
}

export interface PlaceParts {
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

/**
 * Separate city/state/ZIP when the form sent them. Otherwise split an
 * older one-line value. State is the full picklist name. A ZIP is kept
 * only when it is five digits; a legacy ZIP+4 is kept as typed.
 */
export function crmPlace(parts: PlaceParts, legacy?: string | null): { city: string; state: string; zip: string } {
  const direct = [parts.city, parts.state, parts.zip].some((part) => (part ?? "").trim());
  if (!direct) return placeFromLegacyCityStateZip(legacy);
  const zip = zipDigits(parts.zip);
  return {
    city: (parts.city ?? "").trim(),
    state: installationStateForDeal(parts.state) || "",
    zip: zip.length === 5 ? zip : "",
  };
}

/** Zoho Books address state is the two-letter code. */
export function booksPlaceFromCrm(place: { city: string; state: string; zip: string }): { city: string; state: string; zip: string } {
  return {
    city: place.city,
    state: stateAbbreviation(place.state),
    zip: place.zip,
  };
}

/**
 * Contact mailing state. Mailing_State is the text field the app already
 * writes. Mailing_State1 is the full-name picklist on the contact layout.
 * An abbreviation is stored as the full name in both.
 */
export function contactMailingStateFields(state?: string | null): { Mailing_State?: string; Mailing_State1?: string } {
  const full = installationStateForDeal(state);
  if (full) return { Mailing_State: full, Mailing_State1: full };
  const text = (state ?? "").replace(/\s+/g, " ").trim();
  return text ? { Mailing_State: text } : {};
}

/**
 * Currency double for Deal.Amount. Strings like "1,250.50" are accepted.
 * The result is a number with at most two decimal places. NaN and
 * Infinity are omitted.
 */
export function dealAmount(value: unknown): number | undefined {
  let parsed: number;
  if (typeof value === "number") parsed = value;
  else if (typeof value === "string") {
    const trimmed = value.trim().replace(/[$,]/g, "");
    if (!trimmed) return undefined;
    parsed = Number(trimmed);
  } else {
    return undefined;
  }
  if (!Number.isFinite(parsed)) return undefined;
  return roundCurrency(parsed);
}

/** Lookup id. Blank, non-numeric, and the words null/undefined are omitted. */
export function crmLookup(id?: string | null): { id: string } | undefined {
  const trimmed = (id ?? "").trim();
  if (!/^[0-9]+$/.test(trimmed)) return undefined;
  return { id: trimmed };
}

/**
 * Closing_Date. A calendar date already in YYYY-MM-DD is kept. A US
 * M/D/YYYY quote date is converted. Anything else becomes today's date
 * in America/Denver, which is YYYY-MM-DD and never the browser's
 * toLocaleDateString().
 */
export function closingDateForDeal(value?: string | null, now: Date = new Date()): string {
  const trimmed = (value ?? "").trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso && isRealDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const us = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us && isRealDate(Number(us[3]), Number(us[1]), Number(us[2]))) {
    return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function buildDealRecordPayload(deal: DealRecordInput): { [key: string]: unknown } {
  const record: { [key: string]: unknown } = {
    Deal_Name: clipSingleLine(deal.dealName, DEAL_NAME_MAX_LENGTH) || "Window Film",
    Stage: stageValueToSend(resolveOpportunityStage(deal.stage)),
    Closing_Date: closingDateForDeal(deal.closingDate, deal.now),
  };

  const amount = dealAmount(deal.amount);
  if (amount != null) record.Amount = amount;

  const contact = crmLookup(deal.contactId);
  if (contact) record.Contact_Name = contact;
  const account = crmLookup(deal.accountId);
  if (account) record.Account_Name = account;
  const owner = crmLookup(deal.ownerZohoUserId);
  if (owner) record.Owner = owner;

  const jobType = dealType(deal.jobType);
  if (jobType) record.Type = jobType;

  const street = clipSingleLine(deal.installationStreet, DEAL_SINGLE_LINE_MAX_LENGTH);
  if (street) record.Installation_Street = street;
  const city = clipSingleLine(deal.installationCity, DEAL_SINGLE_LINE_MAX_LENGTH);
  if (city) record.Installation_City = city;
  const state = installationStateForDeal(deal.installationState);
  if (state) record.Installation_State = state;
  const zip = clipSingleLine(deal.installationZip, DEAL_SINGLE_LINE_MAX_LENGTH);
  if (zip) record.Installation_Zip = zip;

  const description = clipDescription(deal.description);
  if (description) record.Description = description;

  const notes = clipNotes(deal.installationNotes);
  if (notes) record.Installation_Notes = notes;

  return record;
}

/**
 * Text shown to the rep, plus the field Zoho named. `details` is Zoho's
 * object (api_name, expected_data_type, and the rest) so the next failure
 * does not collapse to "invalid data".
 */
export function formatCrmWriteFailure(action: string, row?: CrmWriteRow | null): string {
  const code = (row?.code ?? "").trim();
  const message = (row?.message ?? "").trim();
  const summary = [code, message].filter(Boolean).join(": ") || "no ID returned";
  const details = row?.details;
  const detailRecord = details && typeof details === "object" ? details as { [key: string]: unknown } : null;
  const apiName = typeof detailRecord?.api_name === "string" ? detailRecord.api_name : "";
  const expected = typeof detailRecord?.expected_data_type === "string" ? detailRecord.expected_data_type : "";
  const field = apiName ? ` field ${apiName}` : "";
  const expectedText = expected ? ` expected ${expected}` : "";
  const detailText = details != null ? ` details ${JSON.stringify(details)}` : "";
  return `${action}: ${summary}${field}${expectedText}${detailText}`;
}

function dealType(value?: string | null): "Residential" | "Commercial" | undefined {
  const trimmed = (value ?? "").trim().toLowerCase();
  if (trimmed === "residential") return "Residential";
  if (trimmed === "commercial") return "Commercial";
  return undefined;
}

function clipSingleLine(value: string | null | undefined, max: number): string {
  const text = (value ?? "").replace(/[\r\n]+/g, " ").replace(/[ \t]+/g, " ").trim();
  if (!text) return "";
  return text.length > max ? text.slice(0, max).trim() : text;
}

function clipDescription(value?: string | null): string {
  const text = (value ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  return text.length > DEAL_DESCRIPTION_MAX_LENGTH ? text.slice(0, DEAL_DESCRIPTION_MAX_LENGTH) : text;
}

function clipNotes(value?: string | null): string {
  const text = (value ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  return text.length > DEAL_INSTALLATION_NOTES_MAX_LENGTH
    ? text.slice(0, DEAL_INSTALLATION_NOTES_MAX_LENGTH)
    : text;
}

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
