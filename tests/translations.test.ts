import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../client/locales/en.json" with { type: "json" };
import ru from "../client/locales/ru.json" with { type: "json" };

type Texts = { [key: string]: string | Texts };

/** Every text's key with the values it takes, such as `request.question {{site}}`. */
const outline = (texts: Texts, path = ""): string[] =>
  Object.entries(texts).flatMap(([key, text]) =>
    typeof text === "string"
      ? [[path + key, ...(text.match(/{{.+?}}/g) ?? []).sort()].join(" ")]
      : outline(text, `${path}${key}.`),
  );

test("the Russian texts match the English ones", () => {
  assert.deepEqual(outline(ru), outline(en));
});
