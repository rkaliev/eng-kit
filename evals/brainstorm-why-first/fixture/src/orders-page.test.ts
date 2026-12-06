import assert from "node:assert/strict";
import test from "node:test";
import { renderOrdersPage } from "./orders-page.ts";

test("lists every order", () => {
	assert.equal(renderOrdersPage().split("\n").length, 4);
});
