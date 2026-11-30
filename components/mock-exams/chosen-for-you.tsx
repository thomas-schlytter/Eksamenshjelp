"use client";

import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

/**
 * «VALGT FOR DEG» (owner, 2026-11-30): an øvingssett made with «Velg for
 * meg» shows the topics the AI chose, one line each with why — on the card
 * in the chat and on the review page, never on the PDF.
 */
export function ChosenForYou({ items, className }: {
	items: ReadonlyArray<{ title: string; reason: string }>;
	className?: string;
}) {
	if (items.length === 0) return null;
	return (
		<div className={cn("flex flex-col gap-1", className)} data-testid="chosen-for-you">
			<p className="font-ui text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Valgt for deg</p>
			<ul className="flex flex-col gap-1">
				{items.map((item) => (
					<li key={item.title} className="text-sm [&_p]:m-0 [&_p]:inline">
						<span className="font-medium">{item.title}: </span>
						<span className="text-muted-foreground">
							<MessageResponse className="inline">{item.reason}</MessageResponse>
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
