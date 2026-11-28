import { CourseNotFound } from "@/components/courses/course-page";
import { MockExamArchivePage } from "@/components/mock-exams/archive-page";
import { getMockExamArchive, readCourse, readSettingsRecord } from "@/src/server";
import { slotsConfigured } from "@/src/core";

// Dynamic: exams are made, handed in and graded all the time.
export const dynamic = "force-dynamic";

/**
 * PRØVEEKSAMENER (/fag/[code]/proveeksamener, 2026-11-28): the archive of
 * the fag's mock exams, read here on the server so the first frame shows
 * the real list. An unknown fagkode renders «Fant ikke faget».
 */
export default async function MockExamArchiveRoute({ params }: { params: Promise<{ code: string }> }) {
	const { code } = await params;
	let wanted = code;
	try {
		wanted = decodeURIComponent(code);
	} catch { /* a malformed escape is just an unknown fag */ }
	const course = readCourse(wanted);
	if (!course.ok) return <CourseNotFound code={wanted.slice(0, 24)} />;
	const archive = getMockExamArchive(course.course.code);
	if (!archive.ok) return <CourseNotFound code={wanted.slice(0, 24)} />;
	return (
		<MockExamArchivePage
			key={course.course.code}
			code={course.course.code}
			name={course.course.name}
			initial={{ entries: archive.entries, losses: archive.losses }}
			initialConfigured={slotsConfigured(readSettingsRecord()?.models)}
		/>
	);
}
