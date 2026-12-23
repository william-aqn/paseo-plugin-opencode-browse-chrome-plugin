import { defineTranslations } from "@getpaseo/plugin/client";
import en from "./locales/en.json";
import ru from "./locales/ru.json";

export const messages = defineTranslations({ resources: { en, ru } });
