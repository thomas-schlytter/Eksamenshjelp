"use client";

import { useEffect, useState } from "react";
import { schoolOf, type School } from "@/src/core";
import { loadPersonal } from "@/components/onboarding/onboarding-model";

/** The learner's school (Innstillinger → Om deg), for texts like «Søker
 *  hos UiO …». NTNU until the settings have loaded, and when none is set:
 *  every learner before flere skoler (03.12.2026) is at NTNU. Reloads when
 *  the settings change (`lh:personal-changed`, sent by the pickers). */
export function useLearnerSchool(): School {
	const [school, setSchool] = useState<School>(() => schoolOf(undefined));
	useEffect(() => {
		let alive = true;
		const load = () => {
			void loadPersonal().then((personal) => {
				if (alive && personal) setSchool(schoolOf(personal));
			});
		};
		load();
		window.addEventListener("lh:personal-changed", load);
		return () => {
			alive = false;
			window.removeEventListener("lh:personal-changed", load);
		};
	}, []);
	return school;
}
