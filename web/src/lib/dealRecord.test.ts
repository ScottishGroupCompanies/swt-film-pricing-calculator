import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEAL_DESCRIPTION_MAX_LENGTH,
  DEAL_INSTALLATION_NOTES_MAX_LENGTH,
  DEAL_NAME_MAX_LENGTH,
  DEFAULT_INSTALLATION_STATE,
  INSTALLATION_STATES,
  booksPlaceFromCrm,
  buildDealRecordPayload,
  closingDateForDeal,
  contactMailingStateFields,
  crmPlace,
  dealAmount,
  formatCrmWriteFailure,
  installationStateForDeal,
  placeFromLegacyCityStateZip,
  stateAbbreviation,
  zipDigits,
} from "./dealRecord.ts";

const REP = "6168763000003573001";

test("Installation_State is the picklist's full name, not the abbreviation", () => {
  assert.equal(installationStateForDeal("CO"), "Colorado");
  assert.equal(installationStateForDeal("tx"), "Texas");
  assert.equal(installationStateForDeal("Colorado"), "Colorado");
  assert.equal(installationStateForDeal("new york"), "New York");
  assert.equal(installationStateForDeal("DC"), undefined);
  assert.equal(installationStateForDeal(""), undefined);
  assert.equal(installationStateForDeal("  "), undefined);

  const record = buildDealRecordPayload({
    dealName: "Zuhse 1037 Castlerock CO DEC26",
    amount: 216,
    installationCity: "Castle Rock",
    installationState: "CO",
    installationZip: "80104",
    ownerZohoUserId: REP,
    jobType: "Residential",
    closingDate: "2026-12-16",
  });
  assert.equal(record.Installation_State, "Colorado");
  assert.equal(record.Type, "Residential");
  assert.equal(record.Stage, "Discovery");
});

test("the state list is the Zoho full names and a new quote defaults to Colorado", () => {
  assert.equal(INSTALLATION_STATES.length, 50);
  assert.equal(INSTALLATION_STATES.includes("Colorado"), true);
  assert.equal(INSTALLATION_STATES.includes("Texas"), true);
  assert.equal(INSTALLATION_STATES.includes("District of Columbia"), false);
  assert.equal(INSTALLATION_STATES.includes("CO"), false);
  assert.equal(DEFAULT_INSTALLATION_STATE, "Colorado");
});

test("an older city/state/ZIP line becomes a full state name", () => {
  assert.deepEqual(placeFromLegacyCityStateZip("centennial co 80112"), {
    city: "Centennial",
    state: "Colorado",
    zip: "80112",
  });
  assert.deepEqual(placeFromLegacyCityStateZip("Boulder, Colorado 80301"), {
    city: "Boulder",
    state: "Colorado",
    zip: "80301",
  });
  assert.equal(stateAbbreviation("Colorado"), "CO");
  assert.equal(stateAbbreviation("tx"), "TX");
  assert.equal(zipDigits("80202-1234"), "80202");
  assert.equal(zipDigits("80a2"), "802");
  assert.deepEqual(contactMailingStateFields("CO"), {
    Mailing_State: "Colorado",
    Mailing_State1: "Colorado",
  });
});

test("separate commercial city, state, and ZIP map to the CRM name and the Books code", () => {
  const account = crmPlace({ city: "Dallas", state: "Texas", zip: "75201" });
  assert.deepEqual(account, { city: "Dallas", state: "Texas", zip: "75201" });
  assert.deepEqual(booksPlaceFromCrm(account), { city: "Dallas", state: "TX", zip: "75201" });
  assert.deepEqual(crmPlace({ city: "Austin", state: "TX", zip: "787" }), {
    city: "Austin",
    state: "Texas",
    zip: "",
  });
  assert.deepEqual(crmPlace({}, "Fort Worth tx 76102"), {
    city: "Fort Worth",
    state: "Texas",
    zip: "76102",
  });
});

test("an unrecognized state is omitted instead of sent to the picklist", () => {
  const record = buildDealRecordPayload({
    dealName: "Test",
    amount: 10,
    installationState: "Not A State",
    closingDate: "2026-12-18",
  });
  assert.equal("Installation_State" in record, false);
});

test("Amount is a number, and a bad amount is left off the record", () => {
  assert.equal(dealAmount("1,250.50"), 1250.5);
  assert.equal(dealAmount(332.14), 332.14);
  assert.equal(dealAmount(0), 0);
  assert.equal(dealAmount("nope"), undefined);
  assert.equal(dealAmount(Number.NaN), undefined);
  assert.equal(dealAmount(Number.POSITIVE_INFINITY), undefined);
  assert.equal(dealAmount(null), undefined);

  const priced = buildDealRecordPayload({
    dealName: "Priced",
    amount: "$1,250.50",
    closingDate: "2026-12-18",
  });
  assert.equal(priced.Amount, 1250.5);
  assert.equal(typeof priced.Amount, "number");

  const missing = buildDealRecordPayload({
    dealName: "Unpriced",
    amount: Number.NaN,
    closingDate: "2026-12-18",
  });
  assert.equal("Amount" in missing, false);
});

test("Amount is rounded to cents so a long float fits Zoho's 16 characters", () => {
  assert.equal(dealAmount(112.33999999999999), 112.34);
  assert.equal(dealAmount(1234.5678901234567), 1234.57);

  const record = buildDealRecordPayload({
    dealName: "Long float",
    amount: 1234.5678901234567,
    closingDate: "2026-12-18",
  });
  const serialized = JSON.stringify(record.Amount);
  assert.equal(serialized, "1234.57");
  assert.ok(serialized.length <= 16);
  const fraction = serialized.split(".")[1] ?? "";
  assert.ok(fraction.length <= 2);

  const cents = buildDealRecordPayload({
    dealName: "Binary cents",
    amount: 112.33999999999999,
    closingDate: "2026-12-18",
  });
  assert.equal(JSON.stringify(cents.Amount), "112.34");
});

test("Closing_Date is YYYY-MM-DD, including a US quote date", () => {
  assert.equal(closingDateForDeal("2026-12-18"), "2026-12-18");
  assert.equal(closingDateForDeal("12/18/2026"), "2026-12-18");
  assert.equal(closingDateForDeal("2/3/2026"), "2026-02-03");
  const denverAfternoon = new Date("2026-12-18T18:00:00Z");
  assert.equal(closingDateForDeal("2026-02-31", denverAfternoon), "2026-12-18");
  assert.equal(closingDateForDeal("December 18, 2026", denverAfternoon), "2026-12-18");

  const record = buildDealRecordPayload({
    dealName: "Dated",
    amount: 10,
    closingDate: "12/18/2026",
  });
  assert.equal(record.Closing_Date, "2026-12-18");
});

test("empty lookups are omitted and a real owner id is an object", () => {
  const record = buildDealRecordPayload({
    dealName: "Owned",
    amount: 10,
    contactId: "",
    accountId: "  ",
    ownerZohoUserId: `  ${REP}  `,
    closingDate: "2026-12-18",
  });
  assert.equal("Contact_Name" in record, false);
  assert.equal("Account_Name" in record, false);
  assert.deepEqual(record.Owner, { id: REP });

  const stale = buildDealRecordPayload({
    dealName: "Stale",
    amount: 10,
    contactId: "undefined",
    accountId: "not-an-id",
    ownerZohoUserId: "",
    closingDate: "2026-12-18",
  });
  assert.equal("Contact_Name" in stale, false);
  assert.equal("Account_Name" in stale, false);
  assert.equal("Owner" in stale, false);
});

test("Deal_Name and single-line address fields are trimmed to Zoho's limits", () => {
  const longName = `${"A".repeat(200)} — Window Film`;
  const record = buildDealRecordPayload({
    dealName: `  ${longName}  `,
    amount: 10,
    installationStreet: `  ${"S".repeat(300)}\n`,
    installationCity: "",
    installationZip: " 80104 ",
    description: `  ${"D".repeat(DEAL_DESCRIPTION_MAX_LENGTH + 50)}  `,
    closingDate: "2026-12-18",
  });
  assert.equal(typeof record.Deal_Name, "string");
  assert.equal((record.Deal_Name as string).length, DEAL_NAME_MAX_LENGTH);
  assert.equal((record.Deal_Name as string).startsWith("A"), true);
  assert.equal((record.Installation_Street as string).length, 255);
  assert.equal("Installation_City" in record, false);
  assert.equal(record.Installation_Zip, "80104");
  assert.equal((record.Description as string).length, DEAL_DESCRIPTION_MAX_LENGTH);
});

test("a blank deal name still sends a name, and Type stays the display value", () => {
  const record = buildDealRecordPayload({
    dealName: "   ",
    amount: 10,
    jobType: "commercial",
    stage: "Proposal",
    closingDate: "2026-12-18",
  });
  assert.equal(record.Deal_Name, "Window Film");
  assert.equal(record.Type, "Commercial");
  assert.equal(record.Stage, "Proposal");
});

test("Installation_Notes is omitted when blank and clipped at 2000", () => {
  const empty = buildDealRecordPayload({
    dealName: "Notes",
    amount: 10,
    installationNotes: "   ",
    closingDate: "2026-12-18",
  });
  assert.equal("Installation_Notes" in empty, false);

  const notes = buildDealRecordPayload({
    dealName: "Notes",
    amount: 10,
    installationNotes: "4 @ 47x23 DR05\n".repeat(400),
    closingDate: "2026-12-18",
  });
  assert.equal((notes.Installation_Notes as string).length, DEAL_INSTALLATION_NOTES_MAX_LENGTH);
});

test("INVALID_DATA names the field and keeps Zoho's details", () => {
  const details = {
    expected_data_type: "picklist",
    api_name: "Installation_State",
    json_path: "$.data[0].Installation_State",
  };
  const text = formatCrmWriteFailure("Failed to create deal", {
    code: "INVALID_DATA",
    message: "invalid data",
    status: "error",
    details,
  });
  assert.match(text, /Failed to create deal: INVALID_DATA: invalid data/);
  assert.match(text, /field Installation_State/);
  assert.match(text, /expected picklist/);
  assert.match(text, /api_name":"Installation_State/);
});
