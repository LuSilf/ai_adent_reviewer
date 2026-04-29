import { mkdir, open, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";

export interface TelemetrySession {
	logPath: string;
	logMeta(kind: string, payload: unknown): Promise<void>;
	logEvent(event: unknown): Promise<void>;
	close(): Promise<void>;
}

export async function openTelemetry(logPath: string, meta: Record<string, unknown>): Promise<TelemetrySession> {
	await mkdir(dirname(logPath), { recursive: true });
	const handle: FileHandle = await open(logPath, "w");

	const write = async (line: unknown): Promise<void> => {
		await handle.write(`${JSON.stringify(line)}\n`);
	};

	await write({ ts: Date.now(), kind: "session:start", meta });

	return {
		logPath,
		async logMeta(kind, payload) {
			await write({ ts: Date.now(), kind, payload });
		},
		async logEvent(event) {
			await write({ ts: Date.now(), kind: "llm:event", event });
		},
		async close() {
			await write({ ts: Date.now(), kind: "session:end" });
			await handle.close();
		},
	};
}
