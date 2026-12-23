import { defineConfig } from "vitepress";
import { shared } from "./shared.ts";
import { en } from "./en.ts";
import { ru } from "./ru.ts";

export default defineConfig({
  ...shared,
  locales: {
    ru: { label: "Русский", lang: "ru", ...ru },
    root: { label: "English", lang: "en", ...en },
  },
});
