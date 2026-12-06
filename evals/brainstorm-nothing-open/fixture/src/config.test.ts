import assert from "node:assert/strict";
import test from "node:test";

test("defaults to localhost", async () => {
	delete process.env.API_URL;
	const { apiUrl } = await import(`./config.ts?${Date.now()}`);
	assert.equal(apiUrl, "http://localhost:3000");
});
