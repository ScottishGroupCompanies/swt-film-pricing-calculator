import assert from "node:assert/strict";
import { test } from "node:test";
import { booksLineItemBody } from "./booksEstimatePayload.ts";

test("line items send a blank unit and no discount fields", () => {
  const body = booksLineItemBody({
    itemId: "item-1",
    name: "Solar Film",
    description: "Kitchen (qty 1) · Solar Bronze",
    rate: 180.5,
    quantity: 1,
  });
  assert.equal(body.unit, "");
  assert.equal(body.quantity, 1);
  assert.equal(body.rate, 180.5);
  assert.equal("discount" in body, false);
  assert.equal("discount_type" in body, false);
  assert.equal(JSON.stringify(body).includes("sf"), false);
});

test("rate is cents and quantity is thousandths, not a long float", () => {
  const body = booksLineItemBody({
    itemId: "item-1",
    name: "Solar Film",
    description: "Kitchen",
    rate: 112.33999999999999,
    quantity: 3.333333333333,
  });
  assert.equal(body.rate, 112.34);
  assert.equal(body.quantity, 3.333);
  assert.equal(JSON.stringify(body.rate), "112.34");
  assert.ok(JSON.stringify(body.rate).length <= 16);
  const rateFraction = JSON.stringify(body.rate).split(".")[1] ?? "";
  assert.ok(rateFraction.length <= 2);

  const ugly = booksLineItemBody({
    itemId: "item-2",
    name: "Fee",
    description: "Fee",
    rate: 1234.5678901234567,
    quantity: 1.0000000004,
  });
  assert.equal(ugly.rate, 1234.57);
  assert.equal(ugly.quantity, 1);
  assert.equal(JSON.stringify(ugly.rate), "1234.57");
});