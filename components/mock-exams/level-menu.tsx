"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDownIcon, NotebookPenIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MOCK_EXAM_LEVELS, MOCK_EXAM_LEVEL_LABEL, type MockExamLevel } from "@/src/core";

/**
 * «LAG PRØVEEKSAMEN» WITH A LEVEL (owner, 2026-11-28): the button opens a
 * small menu with the three levels, «Som eksamen» first; one more click
 * starts it. Used in the fag-chat's top bar and on the fag page.
 */

export const LEVEL_HINT: Record<MockExamLevel, string> = {
	exam: "Like tung som en vanlig eksamen. Gir karakterestimat.",
	easier: "Flere trinn og ingen feller. Bare poeng.",
	harder: "Som den tyngste eksamenen. Bare poeng.",
};

export function MakeMockExamMenu({
	onPick,
	pending = false,
	disabled = false,
	size = "sm",
	align = "right",
	testId = "make-mock-exam",
	className,
	icon = <NotebookPenIcon aria-hidden />,
}: {
	onPick: (level: MockExamLevel) => void;
	pending?: boolean;
	disabled?: boolean;
	size?: "sm" | "lg" | "default";
	align?: "left" | "right";
	testId?: string;
	className?: string;
	icon?: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!open) return;
		root.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
		const close = (refocus: boolean) => {
			setOpen(false);
			if (refocus) button.current?.focus();
		};
		const onPointerDown = (e: PointerEvent) => {
			if (!root.current?.contains(e.target as Node)) close(false);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				// Claimed: Esc closes the menu, never also a turn.
				e.preventDefault();
				e.stopPropagation();
				close(true);
				return;
			}
			if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
			e.preventDefault();
			const items = Array.from(root.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
			const index = items.indexOf(document.activeElement as HTMLElement);
			items[(index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);
	return (
		<div ref={root} className={cn("lh-no-drag relative shrink-0", className)}>
			<Button
				ref={button}
				variant="outline"
				size={size}
				aria-haspopup="menu"
				aria-expanded={open}
				data-testid={testId}
				onClick={() => setOpen((v) => !v)}
				disabled={disabled}
				pending={pending}
			>
				{icon}
				Lag prøveeksamen
				<ChevronDownIcon className="text-muted-foreground" aria-hidden />
			</Button>
			{open && (
				<div
					role="menu"
					aria-label="Velg nivå"
					data-lh-menu
					data-testid={`${testId}-levels`}
					className={cn(
						"absolute top-full z-40 mt-1 flex w-72 flex-col gap-0.5 rounded-lg border bg-popover p-1.5 shadow-xl",
						align === "right" ? "right-0" : "left-0",
					)}
				>
					<p className="px-2.5 pb-1 pt-1.5 font-ui text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Velg nivå</p>
					{MOCK_EXAM_LEVELS.map((level) => (
						<button
							key={level}
							type="button"
							role="menuitem"
							data-testid={`${testId}-level-${level}`}
							className="flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
							onClick={() => {
								setOpen(false);
								onPick(level);
							}}
						>
							<span className="font-ui text-sm font-medium">{MOCK_EXAM_LEVEL_LABEL[level]}</span>
							<span className="font-ui text-xs text-muted-foreground">{LEVEL_HINT[level]}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}

/** The level as a small chip ("Lettere"), for everything but «Som eksamen»
 *  unless `always`. */
export function LevelChip({ level, always = false, className }: { level: MockExamLevel; always?: boolean; className?: string }) {
	if (level === "exam" && !always) return null;
	return (
		<span
			data-testid="mock-exam-level"
			className={cn(
				"inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 font-ui text-[11px] font-semibold uppercase tracking-wide",
				level === "harder" ? "bg-primary/10 text-primary" : level === "easier" ? "bg-muted text-muted-foreground" : "bg-gold/15 text-foreground",
				className,
			)}
		>
			{MOCK_EXAM_LEVEL_LABEL[level]}
		</span>
	);
}
