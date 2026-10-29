import { defineConfig } from "vitepress";
import { shared } from "./shared";
import { en } from "./en";
import { zh } from "./zh";

export default defineConfig({
	...shared,
  // Bound static page rendering memory on shared release hosts.
  buildConcurrency: 4,
	locales: {
		root: { label: "简体中文", ...zh },
		en: { label: "English", ...en },
	},
});
