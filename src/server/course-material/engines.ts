/**
 * Which AI does the fetching. Claude Code (switched on and installed) runs
 * the whole job as its own `claude -p` (Chrome for Canvas, its web tools for
 * the web). Otherwise the app's own background model does what is left:
 * the cheap slot (the researcher on the web, the extractor choosing Canvas
 * files), the same admission as every background job (a key or a connected
 * subscription that allows background use).
 */

import type { ModelRole } from "../../../config.ts";
import { resolveRoleSpec } from "../../core/settings-resolution.ts";
import { piEngineForSpec, type PiEngine } from "../../agent/models.ts";
import { connectionBackgroundAllowed } from "../../agent/subscription-connections.ts";
import { claudeCodeAvailable } from "../claude-code-config.ts";
import { providerKeyPresent } from "../keys.ts";
import { stores } from "../stores.ts";

export function backgroundEngine(role: ModelRole): PiEngine | undefined {
	try {
		const spec = resolveRoleSpec(role, stores.settingsStore.readSettings());
		if (!spec || !providerKeyPresent(spec.provider) || !connectionBackgroundAllowed(spec.provider)) return undefined;
		return piEngineForSpec(spec, true);
	} catch (err) {
		console.info(`[course-material] no usable ${role} model:`, err instanceof Error ? err.message : err);
		return undefined;
	}
}

export { claudeCodeAvailable };
