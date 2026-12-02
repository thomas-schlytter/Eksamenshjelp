/**
 * Dagens sitat (personaliseringsrunden, 02.12.2026). One quote per local
 * day on Hjem: written for the learner by the cheap model when a
 * connection is there, otherwise one from this hand-picked list. Pure.
 *
 * The list: learning, effort, practice and endurance, in bokmål. A known
 * quote carries its author only when the attribution is certain (the
 * source is noted beside it); a saying is «Ordtak»; everything else is
 * written for the app and has no author.
 */

export interface DailyQuote {
	text: string;
	/** "ai" = written for the learner today; "liste" = from QUOTES. */
	source: "ai" | "liste";
	author?: string;
}

export interface ListQuote {
	text: string;
	author?: string;
}

/** The AI quote's length cap (characters). */
export const QUOTE_MAX_CHARS = 140;

export const QUOTES: readonly ListQuote[] = [
	// Attributed: only where the source is certain.
	{ text: "Det vi må lære før vi kan gjøre det, lærer vi ved å gjøre det.", author: "Aristoteles" }, // Den nikomakiske etikk II.1
	{ text: "Vi er det vi gjør gang på gang. Det fremragende er derfor ikke en handling, men en vane.", author: "Will Durant" }, // The Story of Philosophy (1926), om Aristoteles
	{ text: "Det er ikke fordi ting er vanskelige at vi ikke våger. Det er fordi vi ikke våger at de er vanskelige.", author: "Seneca" }, // Brev 104.26
	{ text: "Mens vi utsetter, løper livet forbi.", author: "Seneca" }, // Brev 1.2
	{ text: "Mens vi lærer bort, lærer vi selv.", author: "Seneca" }, // Brev 7.8
	{ text: "Den som har begynt, har gjort halve jobben.", author: "Horats" }, // Epistler I.2.40
	{ text: "Dråpen huler steinen.", author: "Ovid" }, // Epistulae ex Ponto IV.10.5
	{ text: "En reise på tusen mil begynner med ett skritt.", author: "Laozi" }, // Tao Te Ching 64
	{ text: "Å lære uten å tenke er bortkastet. Å tenke uten å lære er farlig.", author: "Konfutse" }, // Samtaler 2.15
	{ text: "Er det ikke en glede å lære, og stadig øve på det man har lært?", author: "Konfutse" }, // Samtaler 1.1
	{ text: "Det som står i veien, blir veien.", author: "Mark Aurel" }, // Selvbetraktninger 5.20
	{ text: "Ingenting stort blir til plutselig.", author: "Epiktet" }, // Samtaler 1.15
	{ text: "Vil du bli bedre, må du tåle å virke dum en stund.", author: "Epiktet" }, // Encheiridion 13
	{ text: "Det er ikke nok å vite, man må også bruke det. Det er ikke nok å ville, man må også gjøre det.", author: "Johann Wolfgang von Goethe" }, // Wilhelm Meisters Wanderjahre
	{ text: "Prøvd før. Feilet før. Ikke noe å si. Prøv igjen. Feil igjen. Feil bedre.", author: "Samuel Beckett" }, // Worstward Ho (1983)
	{ text: "Problemer som er verdt å angripe, viser hva de er verdt ved å slå tilbake.", author: "Piet Hein" }, // Gruk «Problems»
	{ text: "Geni er én prosent inspirasjon og nittini prosent svette.", author: "Thomas Edison" },
	{ text: "Seier venter den som har alt i orden. Hell kaller folk det.", author: "Roald Amundsen" }, // Sydpolen (1912)
	{ text: "Tilfeldighetene favoriserer bare det forberedte sinn.", author: "Louis Pasteur" }, // Forelesning i Lille, 1854
	{ text: "Om jeg har sett lenger, er det fordi jeg har stått på skuldrene til kjemper.", author: "Isaac Newton" }, // Brev til Hooke, 1675
	{ text: "Det første prinsippet er at du ikke må lure deg selv, og du er den som er lettest å lure.", author: "Richard Feynman" }, // Cargo Cult Science (1974)
	{ text: "Det jeg ikke kan lage, forstår jeg ikke.", author: "Richard Feynman" }, // Tavla hans, 1988
	{ text: "Den eneste måten å lære matematikk på, er å gjøre matematikk.", author: "Paul Halmos" }, // A Hilbert Space Problem Book, forordet
	{ text: "Livet er som å sykle. For å holde balansen må du fortsette å bevege deg.", author: "Albert Einstein" }, // Brev til sønnen Eduard, 1930
	{ text: "Livet er ikke lett for noen av oss. Men hva så? Vi må ha utholdenhet, og fremfor alt tro på oss selv.", author: "Marie Curie" }, // Eve Curie, Madame Curie (1937)
	{ text: "Du bommer på hundre prosent av skuddene du ikke tar.", author: "Wayne Gretzky" }, // The Hockey News, 1983
	// Sayings.
	{ text: "Øvelse gjør mester.", author: "Ordtak" },
	{ text: "Mange bekker små gjør en stor å.", author: "Ordtak" },
	{ text: "Rom ble ikke bygd på én dag.", author: "Ordtak" },
	// Written for Eksamenshjelp.
	{ text: "Hver oppgave du får til i dag, er én du ikke må gjette på i eksamenslokalet." },
	{ text: "Det du øver på i dag, er det du kan på eksamensdagen." },
	{ text: "Feil på øving er billige. Ta dem nå." },
	{ text: "Litt hver dag slår mye den siste uka." },
	{ text: "Forstår du hvorfor, husker du hvordan." },
	{ text: "Du trenger ikke være klar for å begynne. Du blir klar av å begynne." },
	{ text: "Én oppgave til. Så én til." },
	{ text: "Det som føles tungt nå, går lett den tiende gangen." },
	{ text: "Gamle eksamener er det nærmeste du kommer et kart over eksamen." },
	{ text: "Forklar det med egne ord, så vet du om du kan det." },
	{ text: "Fremgang er ofte stille. Fortsett likevel." },
	{ text: "Hvert gult tema er et grønt tema som venter på deg." },
	{ text: "Det er lov å stå fast. Det er der læringen skjer." },
	{ text: "Små økter, mange dager. Det er hele hemmeligheten." },
	{ text: "Du kan mer enn du tror, og du lærer mer enn du merker." },
	{ text: "Ta det vanskeligste først, mens hodet er friskt." },
	{ text: "En feil du forstår, er verdt mer enn ti riktige svar du gjettet." },
	{ text: "Tenk på neste trinn, ikke hele trappa." },
	{ text: "Pauser er en del av arbeidet. Hjernen rydder mens du hviler." },
	{ text: "Det du gjentar, blir sittende." },
	{ text: "Start med det du kan, og bygg videre derfra." },
	{ text: "Eksamen er én dag. Forberedelsen er alle dagene før." },
	{ text: "Det du ikke kan i dag, er bare det du ikke har øvd på ennå." },
	{ text: "Sammenlign deg med deg selv i går, ikke med andre." },
	{ text: "Tjue minutter med full konsentrasjon slår to timer med halv." },
	{ text: "Hver gang du prøver igjen, blir veien kortere." },
	{ text: "Tvil er normalt. Regn videre." },
	{ text: "Når det butter, er det fordi du er på vei et sted." },
	{ text: "Les mindre, regn mer." },
	{ text: "Å starte på nytt er ikke å starte fra null." },
	{ text: "En god dag er en dag der du lærte én ting ordentlig." },
];

/** A list quote as the day's quote. `random` in [0, 1); a quote equal to
 *  `avoid` (yesterday's) is skipped so two days never repeat. */
export function pickListQuote(random: number, avoid?: string): DailyQuote {
	const pool = avoid ? QUOTES.filter((q) => q.text !== avoid) : QUOTES;
	const list = pool.length > 0 ? pool : QUOTES;
	const r = Number.isFinite(random) ? Math.min(Math.max(random, 0), 0.999999) : 0;
	const q = list[Math.floor(r * list.length)]!;
	return { text: q.text, source: "liste", ...(q.author ? { author: q.author } : {}) };
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;
/** One pair of outer quote marks around the whole text. */
const WRAPPED = /^["“„«'‘](.*)["”»'’]$/su;
/** A trailing attribution after the closing punctuation: «… i dag. — Ola». */
const ATTRIBUTED = /^(.*[.!?»"”])\s*[—–]\s*[^.!?—–]{1,40}$/u;

/**
 * The model's quote, cleaned: one line, a trailing attribution dropped,
 * the outer quote marks removed (the card sets «»). Null when it breaks
 * the rules: empty, longer than QUOTE_MAX_CHARS, or with emoji.
 */
export function cleanQuoteText(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	let text = raw.replace(/\s+/g, " ").trim();
	text = ATTRIBUTED.exec(text)?.[1] ?? text;
	text = (WRAPPED.exec(text)?.[1] ?? text).trim();
	if (!text || text.length > QUOTE_MAX_CHARS || EMOJI.test(text)) return null;
	return text;
}

/** A /api/daily-quote body, checked; null when it is not one. */
export function asDailyQuote(value: unknown): DailyQuote | null {
	if (typeof value !== "object" || value === null) return null;
	const { text, source, author } = value as Record<string, unknown>;
	if (typeof text !== "string" || !text.trim() || (source !== "ai" && source !== "liste")) return null;
	return { text, source, ...(typeof author === "string" && author.trim() ? { author } : {}) };
}

/** The small line under the quote: the author, «Laget til deg i dag» for
 *  the AI's, «Dagens sitat» for an unattributed list quote. */
export function quoteCaption(quote: DailyQuote): string {
	if (quote.source === "ai") return "Laget til deg i dag";
	return quote.author ?? "Dagens sitat";
}
