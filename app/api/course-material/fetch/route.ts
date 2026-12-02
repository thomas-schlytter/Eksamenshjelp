/**
 * «Hent materiale»: POST starts a background job that fetches earlier exams,
 * solutions and the curriculum into the fagmappe (Canvas or the web);
 * GET ?id= reads its progress. The service: src/server/course-material.
 */
import { courseMaterialFetchGet, courseMaterialFetchPost } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
	return courseMaterialFetchPost(request);
}

export async function GET(request: Request): Promise<Response> {
	return courseMaterialFetchGet(request);
}
