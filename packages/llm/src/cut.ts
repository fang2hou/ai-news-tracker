// Constrained decoding can end a JSON string at a quote the model meant as text. Quoting a value
// inside a code span (`"protocol": "2026-07-28"`), DeepSeek and GLM have both written `"` instead
// of `\"`; the grammar closed the string there and completed the object, and the provider still
// reported a normal stop. What is left ends inside the code span: an opening backtick, perhaps a
// little code, and nothing after it.
//
// A backtick can also be content, as when a release fixes typing one. So a string is only taken
// as cut when its last unclosed backtick run is followed by code to the very end: no sentence end
// or closing bracket or quote, no CJK text, which code before a quote does not hold, and no word
// set apart by a space right after the backtick, as a backtick named in a sentence is.

// A closing quote or bracket, or a terminal mark before them, in English, Chinese and Japanese.
const ENDED = /(?:[.!?。！？…｡]|["'”’」』）)\]】〕》］｣])$/u;
const SPACED_WORD = /^\s+\S*\p{L}/u;
const CODE_BEFORE = /^[!-~]$/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// An identifier, a number or a label has neither; prose has one or the other.
const PROSE = /[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// The text after the last backtick run that no later run of the same length closes, as CommonMark
// pairs code span delimiters; a run after a backslash is escaped. Null when every run is closed.
function unclosedTail(text: string): string | null {
  const runs = Array.from(text.matchAll(/`+/gu), (run) => ({
    at: run.index,
    length: run[0].length,
  }));
  let tail: string | null = null;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index];
    if (run === undefined || text[run.at - 1] === "\\") continue;
    const close = runs.findIndex((other, at) => at > index && other.length === run.length);
    if (close !== -1) {
      index = close;
      continue;
    }
    const end = run.at + run.length;
    // A last run right after code closes a span whose opener a literal backtick before it took,
    // as in `反引号 ` 后可补全 `@``.
    if (end === text.length && CODE_BEFORE.test(text[run.at - 1] ?? "")) continue;
    tail = text.slice(end);
  }
  return tail;
}

/** Whether `text` was cut inside a code span it opened. */
export function cutInCodeSpan(text: string): boolean {
  if (!PROSE.test(text)) return false;
  const tail = unclosedTail(text);
  if (tail === null || SPACED_WORD.test(tail)) return false;
  const code = tail.trim();
  return !ENDED.test(code) && !CJK.test(code);
}
