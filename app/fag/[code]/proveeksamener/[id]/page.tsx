import Link from "next/link";
import { CourseNotFound } from "@/components/courses/course-page";
import { MockExamReviewPage } from "@/components/mock-exams/review-page";
import { Button } from "@/components/ui/button";
import { getMockExamReview, readCourse } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * TILBAKEMELDINGSSIDEN (/fag/[code]/proveeksamener/[id], 2026-11-28): one
 * graded mock exam with its key. Not graded yet → a short page that points
 * back to the archive (the key stays hidden until the result exists).
 */
export default async function MockExamReviewRoute({ params }: { params: Promise<{ code: string; id: string }> }) {
	const { code, id } = await params;
	let wanted = code;
	try {
		wanted = decodeURIComponent(code);
	} catch { /* a malformed escape is just an unknown fag */ }
	const course = readCourse(wanted);
	if (!course.ok) return <CourseNotFound code={wanted.slice(0, 24)} />;
	const review = getMockExamReview(course.course.code, id);
	if (!review.ok) {
		return (
			<div className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center" data-testid="review-unavailable">
				<p className="font-title text-2xl font-semibold tracking-tight">
					{review.code === "not_graded" ? "Prøveeksamenen er ikke rettet ennå" : "Fant ikke prøveeksamenen"}
				</p>
				<p className="max-w-md font-ui text-sm text-muted-foreground">
					{review.code === "not_graded" ? "Lever den i appen eller legg inn besvarelsen i fag-chatten, så kommer rettingen hit." : "Den kan være slettet."}
				</p>
				<Button asChild variant="outline">
					<Link href={`/fag/${encodeURIComponent(course.course.code)}/proveeksamener`}>Til prøveeksamenene</Link>
				</Button>
			</div>
		);
	}
	return (
		<MockExamReviewPage
			key={review.exam.id}
			code={course.course.code}
			courseName={course.course.name}
			exam={review.exam}
			answers={review.answers}
			result={review.result}
			topicTitles={review.topicTitles}
		/>
	);
}
