export type FindingCategory = "rule" | "bug" | "security" | "error-handling" | "logic";

export interface Finding {
	file: string;
	line: number | null;
	category: FindingCategory;
	rule_ref: string | null;
	quote: string;
	issue: string;
}

export type Verdict = "clean" | "issues_found";

export interface ReviewPayload {
	verdict: Verdict;
	findings: Finding[];
}

export interface ParseOk {
	ok: true;
	payload: ReviewPayload;
}

export interface ParseFail {
	ok: false;
	error: string;
	rawText: string;
}

export type ParseResult = ParseOk | ParseFail;

const CATEGORIES: ReadonlySet<FindingCategory> = new Set([
	"rule",
	"bug",
	"security",
	"error-handling",
	"logic",
]);

function stripCodeFence(text: string): string {
	const trimmed = text.trim();
	const fenceMatch = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
	return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function validateFinding(raw: unknown, index: number): Finding {
	if (!raw || typeof raw !== "object") {
		throw new Error(`findings[${index}]: not an object`);
	}
	const r = raw as Record<string, unknown>;
	const file = r.file;
	const line = r.line;
	const category = r.category;
	const ruleRef = r.rule_ref;
	const quote = r.quote;
	const issue = r.issue;

	if (typeof file !== "string" || file.trim() === "") {
		throw new Error(`findings[${index}].file: string required`);
	}
	if (line !== null && typeof line !== "number") {
		throw new Error(`findings[${index}].line: number or null required`);
	}
	if (typeof category !== "string" || !CATEGORIES.has(category as FindingCategory)) {
		throw new Error(`findings[${index}].category: one of ${[...CATEGORIES].join(", ")}`);
	}
	if (ruleRef !== null && typeof ruleRef !== "string") {
		throw new Error(`findings[${index}].rule_ref: string or null required`);
	}
	if (typeof quote !== "string") {
		throw new Error(`findings[${index}].quote: string required`);
	}
	if (typeof issue !== "string" || issue.trim() === "") {
		throw new Error(`findings[${index}].issue: non-empty string required`);
	}

	return {
		file,
		line: line ?? null,
		category: category as FindingCategory,
		rule_ref: ruleRef ?? null,
		quote,
		issue,
	};
}

export function parseReview(text: string): ParseResult {
	const candidate = stripCodeFence(text);
	let parsed: unknown;
	try {
		parsed = JSON.parse(candidate);
	} catch (err) {
		return {
			ok: false,
			error: `JSON.parse failed: ${err instanceof Error ? err.message : String(err)}`,
			rawText: text,
		};
	}

	if (!parsed || typeof parsed !== "object") {
		return { ok: false, error: "root is not an object", rawText: text };
	}

	const obj = parsed as Record<string, unknown>;
	const verdict = obj.verdict;
	const findingsRaw = obj.findings;

	if (verdict !== "clean" && verdict !== "issues_found") {
		return { ok: false, error: `verdict: expected "clean" or "issues_found", got ${JSON.stringify(verdict)}`, rawText: text };
	}
	if (!Array.isArray(findingsRaw)) {
		return { ok: false, error: "findings: array required", rawText: text };
	}

	try {
		const findings = findingsRaw.map(validateFinding);
		if (verdict === "clean" && findings.length > 0) {
			return { ok: false, error: 'verdict "clean" requires empty findings', rawText: text };
		}
		if (verdict === "issues_found" && findings.length === 0) {
			return { ok: false, error: 'verdict "issues_found" requires non-empty findings', rawText: text };
		}
		return { ok: true, payload: { verdict, findings } };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err), rawText: text };
	}
}

function categoryTag(f: Finding): string {
	if (f.category === "rule" && f.rule_ref) {
		return `**[rule: ${f.rule_ref}]**`;
	}
	return `**[${f.category}]**`;
}

export function renderMarkdown(payload: ReviewPayload): string {
	if (payload.verdict === "clean") {
		return "Нарушений правил и явных багов не замечено.";
	}

	const blocks = payload.findings.map((f) => {
		const location = f.line !== null ? `\`${f.file}:${f.line}\`` : `\`${f.file}\``;
		const quote = f.quote.trim().length > 0 ? `\n> \`${f.quote}\`` : "";
		return `- ${categoryTag(f)} — ${location}${quote}\n  ${f.issue}`;
	});

	return `**Найдено замечаний: ${payload.findings.length}**\n\n${blocks.join("\n\n")}`;
}

export function renderParseFailure(fail: ParseFail): string {
	return [
		"⚠ Модель вернула невалидный JSON — выкладываю сырой ответ.",
		"",
		`Ошибка парсинга: \`${fail.error}\``,
		"",
		"<details><summary>Сырой ответ модели</summary>",
		"",
		"```",
		fail.rawText,
		"```",
		"",
		"</details>",
	].join("\n");
}
