export const BOT_MARKER = "<!-- pi-reviewer v1 -->";

export function withMarker(body: string): string {
	if (body.includes(BOT_MARKER)) {
		return body;
	}
	return `${body}\n\n${BOT_MARKER}`;
}

export function hasMarker(body: string): boolean {
	return body.includes(BOT_MARKER);
}
