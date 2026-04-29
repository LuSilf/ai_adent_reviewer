import { strict as assert } from "node:assert";
import { test } from "node:test";
import { BOT_MARKER, hasMarker, withMarker } from "./identity.js";

test("BOT_MARKER — generic pi-reviewer marker", () => {
	assert.equal(BOT_MARKER, "<!-- pi-reviewer v1 -->");
});

test("withMarker appends marker to clean body", () => {
	const out = withMarker("hello");
	assert.ok(out.endsWith(BOT_MARKER));
	assert.ok(out.startsWith("hello"));
});

test("withMarker is idempotent — already-marked body returned as is", () => {
	const already = `text\n\n${BOT_MARKER}`;
	const out = withMarker(already);
	assert.equal(out, already);
});

test("hasMarker detects marker in body", () => {
	assert.equal(hasMarker(`x\n${BOT_MARKER}\ny`), true);
	assert.equal(hasMarker("plain"), false);
});
