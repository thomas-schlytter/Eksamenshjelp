"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CLAUDE_CODE_MINIMUM_VERSION, type ClaudeCodeStatus, type UserSettings } from "@/src/core";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { Button } from "@/components/ui/button";
import { Toggle } from "./controls";

export function claudeCodeStatusLabel(status: ClaudeCodeStatus | null): string {
	switch (status?.state) {
		case "not-found": return "Ikke funnet";
		case "meets-minimum": return `Versjon ${status.version} · oppfyller minstekravet`;
		case "update-required": return `Versjon ${status.version} · må oppdateres`;
		default: return "Kunne ikke sjekke versjonen";
	}
}

/** POST /api/claude-code/test (src/server/claude-code.ts). */
type ClaudeTestResult = { ok: true } | { ok: false; reason: "not-installed" | "not-logged-in" | "timeout" | "error"; message: string };
const TEST_FAILED = "Kunne ikke teste tilkoblingen. Prøv igjen.";

function isTestResult(value: unknown): value is ClaudeTestResult {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return v.ok === true || (v.ok === false && typeof v.message === "string" && v.message.length > 0
		&& ["not-installed", "not-logged-in", "timeout", "error"].includes(v.reason as string));
}

export function ClaudeCodeInstallationStatus() {
	const [enabled, setEnabled] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<ClaudeCodeStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const request = useRef<AbortController | null>(null);
	const settingsRead = useRef<AbortController | null>(null);
	const settingsWrite = useRef<AbortController | null>(null);
	const [testing, setTesting] = useState(false);
	const [testResult, setTestResult] = useState<ClaudeTestResult | null>(null);
	const testRequest = useRef<AbortController | null>(null);

	const read = useCallback(async () => {
		settingsRead.current?.abort();
		const controller = new AbortController();
		settingsRead.current = controller;
		setLoaded(false);
		try {
			const response = await fetch("/api/settings", { cache: "no-store", signal: controller.signal });
			if (!response.ok) throw new Error("settings unavailable");
			const body = await response.json() as { settings: UserSettings | null };
			if (!controller.signal.aborted) {
				setEnabled(body.settings?.claudeCode?.enabled === true);
				setLoaded(true);
				setError(null);
			}
		} catch {
			if (!controller.signal.aborted) setError("Kunne ikke laste innstillingene for Claude Code.");
		}
	}, []);
	useEffect(() => {
		void read();
		return () => { settingsRead.current?.abort(); settingsWrite.current?.abort(); testRequest.current?.abort(); };
	}, [read]);
	useSettingsSaved((section) => { if (section === "claudeCode") void read(); });

	const save = async (next: boolean) => {
		const controller = new AbortController();
		settingsWrite.current = controller;
		settingsRead.current?.abort();
		setSaving(true);
		setError(null);
		try {
			const response = await fetch("/api/settings/claudeCode", { method: "PUT", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ enabled: next }), signal: controller.signal });
			if (!response.ok) throw new Error("settings write failed");
			const body = await response.json() as { settings: UserSettings };
			if (typeof body.settings?.claudeCode?.enabled !== "boolean") throw new Error("invalid settings response");
			if (!controller.signal.aborted) {
				setEnabled(body.settings.claudeCode.enabled);
				notifySettingsSaved("claudeCode");
			}
		} catch {
			if (!controller.signal.aborted) setError("Kunne ikke lagre innstillingene for Claude Code.");
		} finally {
			if (!controller.signal.aborted) setSaving(false);
		}
	};

	const refresh = useCallback(async () => {
		if (!enabled) return;
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		try {
			const response = await fetch("/api/claude-code", { cache: "no-store", signal: controller.signal, headers: { "x-learnharness-claude-code": "1" } });
			if (!response.ok) throw new Error("status unavailable");
			const value = await response.json() as ClaudeCodeStatus;
			if (!["not-found", "meets-minimum", "update-required", "version-unchecked"].includes(value.state)
				|| value.minimumVersion !== CLAUDE_CODE_MINIMUM_VERSION
				|| (value.version !== null && (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)))) throw new Error("invalid status");
			if (!controller.signal.aborted) setStatus(value);
		} catch {
			if (!controller.signal.aborted) setStatus(null);
		} finally {
			if (!controller.signal.aborted) setBusy(false);
		}
	}, [enabled]);
	useEffect(() => {
		if (enabled) void refresh();
		else { request.current?.abort(); setStatus(null); setBusy(false); testRequest.current?.abort(); setTesting(false); setTestResult(null); }
		return () => request.current?.abort();
	}, [enabled, refresh]);

	/** One short message through Claude Code: the only check that sees the login. */
	const runTest = async () => {
		testRequest.current?.abort();
		const controller = new AbortController();
		testRequest.current = controller;
		setTesting(true);
		setTestResult(null);
		try {
			const response = await fetch("/api/claude-code/test", { method: "POST", cache: "no-store", signal: controller.signal, headers: { "x-learnharness-claude-code": "1" } });
			const value: unknown = await response.json().catch(() => null);
			if (!isTestResult(value)) throw new Error("invalid test response");
			if (!controller.signal.aborted) setTestResult(value);
		} catch {
			if (!controller.signal.aborted) setTestResult({ ok: false, reason: "error", message: TEST_FAILED });
		} finally {
			if (!controller.signal.aborted) setTesting(false);
		}
	};
	// The not-logged-in message says «Sjekk på nytt»: after a failed test that button tests again too.
	const checkAgain = () => {
		void refresh();
		if (testResult && !testResult.ok) void runTest();
	};

	return <div className="space-y-2" data-testid="claude-code-installation">
		<div className="flex items-center gap-3">
			<span className="font-prose text-(length:--lh-prose-size) text-foreground">Claude Code</span>
			<Toggle label="Claude Code" checked={enabled} disabled={!loaded || saving} onChange={(next) => void save(next)} />
		</div>
		{error && <p role="alert" className="text-xs text-status-red-ink">{error}</p>}
		{enabled && <>
			<div className="flex flex-wrap items-center gap-3">
				<span role="status" className="text-xs text-muted-foreground">{busy ? "Sjekker…" : claudeCodeStatusLabel(status)}</span>
				<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" disabled={busy || testing} onClick={checkAgain} data-testid="claude-code-check-again">Sjekk på nytt</Button>
				<Button type="button" size="xs" variant="outline" className="cursor-pointer disabled:cursor-not-allowed" disabled={testing} onClick={() => void runTest()} data-testid="claude-code-test">Test tilkoblingen</Button>
			</div>
			{testing && <p role="status" className="text-xs text-muted-foreground" data-testid="claude-code-test-result">Sender en kort testmelding til Claude …</p>}
			{!testing && testResult?.ok === true && <p role="status" className="text-xs text-foreground" data-testid="claude-code-test-result">Claude svarte. Du er koblet til.</p>}
			{!testing && testResult?.ok === false && <p role="alert" className="text-xs text-status-red-ink" data-testid="claude-code-test-result">{testResult.message}</p>}
			<p className="text-xs leading-relaxed text-muted-foreground"><strong className="font-medium">Installer Claude Code og logg inn i terminalen, og velg deretter en Claude Code-modell her.</strong> Eksamenshjelp starter det ved behov, uten noen bakgrunnsprosess.</p>
			<p className="text-xs leading-relaxed text-muted-foreground">Statusen sjekker bare installasjon og versjon, ikke innlogging, modelltilgang eller kvote. «Test tilkoblingen» sender en kort melding til Claude og viser om du er logget inn. Claude Code styrer faktureringen. Krever v{CLAUDE_CODE_MINIMUM_VERSION} eller nyere. <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">Oppsett ↗</a></p>
			<p className="text-xs leading-relaxed text-muted-foreground">Kontroller selv det AI-en påstår. Det kan være unøyaktig, ufullstendig, misvisende eller utdatert.</p>
		</>}
	</div>;
}
