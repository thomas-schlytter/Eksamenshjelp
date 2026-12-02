"use client";
/**
 * «Det jeg har lært av tilbakemeldingene dine» (tommel-runden, 02.12.2026).
 *
 * CONTRACT: the settings agent mounts this inside the «Om deg» section;
 * the feedback agent implements it (list the learned rules, delete one,
 * «Glem alt»).
 *
 * «Glem denne» deletes one rule; the server remembers its text so the next
 * distillation never brings it back. «Glem alt» deletes the rules and every
 * raw thumbs up/down, after a confirmation inside the list (no confirm()).
 * Server side: src/server/answer-feedback-http.ts.
 */
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "@/components/settings/controls";
import { ANSWER_FEEDBACK_HEADERS, forgetCachedRatings } from "@/components/message-feedback";

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const LEARNED_RULES_EMPTY = "Når du gir tommel opp eller ned på svarene, lærer appen hva du liker. Det den har lært, dukker opp her.";

type LearnedRule = { id: string; text: string };
type Loaded = { rules: LearnedRule[]; feedbackCount: number };

/** The list itself, pure (the render tests pin it). */
export function LearnedRulesView({
	data,
	confirming,
	busy,
	error,
	onForget,
	onAskForgetAll,
	onForgetAll,
	onCancel,
}: {
	data: Loaded | null;
	confirming: boolean;
	busy: boolean;
	error: string | null;
	onForget: (id: string) => void;
	onAskForgetAll: () => void;
	onForgetAll: () => void;
	onCancel: () => void;
}) {
	return (
		<SettingsGroup label="Det jeg har lært av tilbakemeldingene dine" testid="learned-rules">
			{data === null ? (
				<p className="text-xs text-muted-foreground">Henter …</p>
			) : data.rules.length === 0 ? (
				<p data-testid="learned-rules-empty" className="text-sm text-muted-foreground">
					{LEARNED_RULES_EMPTY}
				</p>
			) : (
				<ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
					{data.rules.map((rule) => (
						<li key={rule.id} data-testid="learned-rule" className="flex items-start justify-between gap-3 py-1.5 pr-1.5 pl-3">
							<span className="min-w-0 py-0.5 text-sm">{rule.text}</span>
							<button
								type="button"
								aria-label="Glem denne"
								disabled={busy}
								onClick={() => onForget(rule.id)}
								className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50", FOCUS_RING)}
							>
								<X className="size-3.5" aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
			)}
			{error && (
				<p role="alert" className="text-xs text-destructive">
					{error}
				</p>
			)}
			{data !== null && (data.rules.length > 0 || data.feedbackCount > 0) && (
				confirming ? (
					<div data-testid="learned-rules-confirm" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
						<p className="text-sm">Appen glemmer reglene og alle tommel opp og ned du har gitt. Det kan ikke angres.</p>
						<div className="flex items-center gap-2">
							<button
								type="button"
								disabled={busy}
								onClick={onForgetAll}
								className={cn("rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-destructive/90 disabled:opacity-50 dark:bg-destructive/60", FOCUS_RING)}
							>
								Glem alt
							</button>
							<button type="button" onClick={onCancel} className={cn("rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent", FOCUS_RING)}>
								Avbryt
							</button>
						</div>
					</div>
				) : (
					<div>
						<button
							type="button"
							data-testid="learned-rules-forget-all"
							onClick={onAskForgetAll}
							className={cn("rounded-md border border-border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent", FOCUS_RING)}
						>
							Glem alt
						</button>
					</div>
				)
			)}
		</SettingsGroup>
	);
}

export function LearnedRulesList() {
	const [data, setData] = useState<Loaded | null>(null);
	const [confirming, setConfirming] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		fetch("/api/answer-feedback/rules", { cache: "no-store", headers: ANSWER_FEEDBACK_HEADERS })
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then((body: Partial<Loaded>) => {
				if (!cancelled) setData({ rules: body.rules ?? [], feedbackCount: body.feedbackCount ?? 0 });
			})
			.catch(() => {
				if (!cancelled) {
					setData({ rules: [], feedbackCount: 0 });
					setError("Klarte ikke å hente det appen har lært.");
				}
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const forget = async (id: string) => {
		if (!data || busy) return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/answer-feedback/rules?${new URLSearchParams({ id })}`, { method: "DELETE", headers: ANSWER_FEEDBACK_HEADERS });
			// 404: already gone (a distillation replaced it); drop it here too.
			if (res.ok || res.status === 404) setData((cur) => (cur ? { ...cur, rules: cur.rules.filter((r) => r.id !== id) } : cur));
			else setError("Klarte ikke å slette regelen. Prøv igjen.");
		} catch {
			setError("Klarte ikke å slette regelen. Prøv igjen.");
		} finally {
			setBusy(false);
		}
	};

	const forgetAll = async () => {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch("/api/answer-feedback/all", { method: "DELETE", headers: ANSWER_FEEDBACK_HEADERS });
			if (res.ok) {
				forgetCachedRatings();
				setData({ rules: [], feedbackCount: 0 });
				setConfirming(false);
			} else {
				setError("Klarte ikke å slette alt. Prøv igjen.");
			}
		} catch {
			setError("Klarte ikke å slette alt. Prøv igjen.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<LearnedRulesView
			data={data}
			confirming={confirming}
			busy={busy}
			error={error}
			onForget={(id) => void forget(id)}
			onAskForgetAll={() => setConfirming(true)}
			onForgetAll={() => void forgetAll()}
			onCancel={() => setConfirming(false)}
		/>
	);
}
