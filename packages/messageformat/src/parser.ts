import {
  CHAR_0,
  CHAR_9,
  CHAR_CLOSE,
  CHAR_ESCAPE,
  CHAR_MINUS,
  CHAR_OPEN,
  CHAR_SEP,
  CHAR_SUB_VAR,
} from "./chars.js";
import {
  type Context,
  MessageOpType,
  type PluralToken,
  type SelectToken,
  type SimpleToken,
  type Submessages,
  type TextToken,
  type Token,
  type VariableToken,
} from "./types.js";

const PLURAL = /^(?:(=\d+(\.\d+)?)|zero|one|two|few|many|other)$/;

// We should use trimEnd instead of trimRight, but need to fallback if it doesn't exits
const trimEndFn = String.prototype.trimEnd ?? String.prototype.trimRight; // NOSONAR

function trimEnd(str: string): string {
  return trimEndFn.call(str);
}

/**
 * Writes a nice code frame to show where an error happened.
 *
 * @param context
 */
function codeFrame(context: Context) {
  const beforeLength = Math.max(0, context.i - 5);

  const before = context.msg.substring(beforeLength, beforeLength + 5);
  const current = context.msg[context.i];
  const after = context.msg.substring(context.i + 1, context.i + 6);

  return `"…${before}[${current}]${after}…"`;
}

/**
 * Create an error to explain that something was unexpected
 *
 * @param char
 * @param index
 */
function unexpected(char: string, index: number): SyntaxError {
  return new SyntaxError(`unexpected ${char} at position ${index}`);
}

/**
 * Create an error to explain that something was expected
 *
 * @param char
 * @param context
 */
function expected(char: string, context: Context): SyntaxError {
  const index = context.i;
  const found = context.msg[index];

  return new SyntaxError(
    `expected ${char} at position ${index} but found ${
      found || "eof"
    }. ${codeFrame(context)}`,
  );
}

/**
 * Reads the UTF-16 code unit at `i`. Every character read goes through here.
 *
 * charCodeAt is faster than codePointAt, and gives the same results here: every character
 * the parser looks for is in the BMP, so a surrogate half never matches one of them.
 * Past the end of the string it returns NaN, which also matches nothing.
 */
function codeAt(msg: string, i: number): number {
  return msg.charCodeAt(i); // NOSONAR: deliberate, see above
}

function get(context: Context): number {
  return codeAt(context.msg, context.i);
}

function isIdentifierChar(char: number): boolean {
  return (
    char !== CHAR_OPEN &&
    char !== CHAR_CLOSE &&
    char !== CHAR_SEP &&
    char !== CHAR_SUB_VAR &&
    char !== CHAR_ESCAPE &&
    !isWhitespaceChar(char)
  );
}

// The hot loops below copy context fields into locals and write `i` back once at the end;
// that's noticeably faster than going through the context object for every character.

function readIdentifier(context: Context): string {
  const { msg, l } = context;
  const start = context.i;
  let i = start;

  while (i < l && isIdentifierChar(codeAt(msg, i))) {
    ++i;
  }

  context.i = i;
  return msg.substring(start, i);
}

export function isWhitespaceChar(code: number): boolean {
  // Fast path: below 0x85 only tab, line breaks and space are whitespace
  if (code < 0x85) {
    return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  }

  return (
    code === 0x85 || // …
    code === 0xa0 || // NBSP
    code === 0x180e || // MONGOLIAN VOWEL SEPARATOR
    (code >= 0x2000 && code <= 0x200d) || // en Quad, Em Quad, en Space, Em Space, Three-Per-Em space, Four-Per-Em Space, Six-Per-Em Space, Figure Space, Punctuation Space, Thin Space, Hair Space, Zero Width Space, Zero Width Non-Joiner, Zero-width Joiner
    code === 0x2028 || // Line Separator
    code === 0x2029 || // Paragraph Separator
    code === 0x202f || // Narrow No-Break Space
    code === 0x205f || // Medium Mathematical Space
    code === 0x2060 || // Word Joiner
    code === 0x3000 || // Ideographic Space
    code === 0xfeff // Zero width no-break space
  );
}

/**
 * Eat all available spaces and advance the context
 * @param context
 */
function skipSpace(context: Context): void {
  const { msg, l } = context;
  let i = context.i;

  while (i < l && isWhitespaceChar(codeAt(msg, i))) {
    ++i;
  }

  context.i = i;
}

/**
 * Asserts there is a separator and eat the space after it
 *
 * ```
 * {numBooks, plural, one {book} other {books}}
 *          ^^      ^^
 * ```
 * @param char
 * @param context
 */
function skipSeparator(char: number, context: Context) {
  if (char !== CHAR_SEP) {
    throw expected(
      `${String.fromCodePoint(CHAR_SEP)} or ${String.fromCodePoint(CHAR_CLOSE)}`,
      context,
    );
  }
  ++context.i;
  skipSpace(context);
}

/**
 * Add a token and returns the next index
 * @param context
 * @param token
 * @returns
 */
function add(context: Context, token: Token): number {
  context.result.push(token);
  return ++context.nextIndex;
}

/**
 * Parse text
 *
 * Stops when it finds an open `{`, close `}` or sub-variable character `#` character. except if preceded by escape characters
 *
 * Returns string without escape characters
 *
 * @param context
 * @param specialHash
 */
function parseText(context: Context, specialHash = false): string {
  const { msg, l } = context;
  const start = context.i;
  let i = start;

  // Stores all the escape characters to remove once we reached the end of the text
  const toRemove = [];

  while (i < l) {
    let char = codeAt(msg, i);
    if (
      char === CHAR_OPEN ||
      char === CHAR_CLOSE ||
      (specialHash && char === CHAR_SUB_VAR)
    ) {
      break;
    }

    if (char !== CHAR_ESCAPE) {
      i++;
      continue;
    }

    // Since it's an escape, jump to the next character
    ++i;
    char = codeAt(msg, i);

    if (char === CHAR_ESCAPE) {
      // Escaped Escape Character
      // Remove one of the two escape characters
      toRemove.unshift(i - start);
      ++i;
    } else if (
      char === CHAR_OPEN ||
      char === CHAR_CLOSE ||
      (specialHash && char === CHAR_SUB_VAR)
    ) {
      toRemove.unshift(i - start - 1);

      // Special Character
      // Escaping a special character will move forward the string until it finds the next
      // escape character (unless it's an escaped escape character)
      while (++i < l) {
        char = codeAt(msg, i);

        if (char === CHAR_ESCAPE) {
          // Always ignore the escape character itself
          toRemove.unshift(i - start);

          // If we find a second escape character, we continue, otherwise we stop
          ++i;
          char = codeAt(msg, i);
          if (char !== CHAR_ESCAPE) {
            break;
          }
        }
      }
    } else {
      // This is not escaping a special character, we keep it
      ++i;
    }
  }

  context.i = i;
  let out = msg.substring(start, i);

  // Remove all escapes from the final string
  for (const idx of toRemove) {
    out = out.substring(0, idx) + out.substring(idx + 1);
  }

  return out;
}

/**
 * Parses a single sub-message block, including any trailing space
 *
 * ```
 * {numBooks, plural, one {book} other {books}}
 *                        ^^^^^^^
 * ```
 */
function parseSubmessage(
  context: Context,
  parent: VariableToken,
  specialHash: boolean,
): number {
  const startAt = context.nextIndex;
  skipSpace(context);
  if (get(context) !== CHAR_OPEN) {
    throw expected(String.fromCodePoint(CHAR_OPEN), context);
  }

  ++context.i;

  // Eat the block until we reach its closing tag
  // eslint-disable-next-line @swissquote/swissquote/@typescript-eslint/no-use-before-define
  parseAST(context, parent, specialHash);

  if (get(context) !== CHAR_CLOSE) {
    throw expected(String.fromCodePoint(CHAR_CLOSE), context);
  }

  ++context.i;
  skipSpace(context);

  add(context, { t: MessageOpType.END });

  return startAt;
}

/**
 * Separates the sub messages of a plural, select or selectordinal blocks into separate tokens
 *
 * ```
 * {numBooks, plural, one {book} other {books}}
 *                    ^^^^^^^^^^^^^^^^^^^^^^^^
 * ```
 *
 * @param context
 * @param parent
 * @param specialHash only in the case of plurals or selectordinal, we give a special treatment to #
 * @param matcher The Regular Expression to use to find a sub message identifier
 */
function parseSubmessages(
  context: Context,
  parent: VariableToken,
  specialHash: boolean,
  isPlural: boolean,
): Submessages {
  const submessages: Submessages = {} as Submessages;

  // Continue until we reach the end of the string or a block closing
  while (context.i < context.l && get(context) !== CHAR_CLOSE) {
    const selector = readIdentifier(context);
    if (!selector) {
      throw expected("sub-message selector", context);
    }

    if (isPlural && !PLURAL.test(selector)) {
      throw expected(
        "selector to be one of 'zero', 'one', 'two', 'few', 'many', 'other' or '=' followed by a digit",
        context,
      );
    }

    submessages[selector] = parseSubmessage(context, parent, specialHash);
  }

  if (!submessages.other) {
    throw expected("other sub-message", context);
  }

  return submessages;
}

function isDigit(char: number): boolean {
  return (char >= CHAR_0 && char <= CHAR_9) || char === CHAR_MINUS;
}

/**
 * Parse the offset part of a plural, if it is present
 *
 * ```
 * {numBooks, plural, offset:1 one {book} other {books}}
 *                    ^^^^^^^^
 * ```
 *
 * @param context
 */
function parseOffset(context: Context): number {
  let n = 0;

  if (context.msg.substring(context.i, context.i + 7) === "offset:") {
    context.i += 7;

    const start = context.i;
    while (
      context.i < context.l &&
      isDigit(get(context))
    ) {
      ++context.i;
    }

    const extracted = context.msg.substring(start, context.i);
    if (!extracted) {
      throw expected("offset number", context);
    }

    n = Number.parseInt(extracted, 10);
  }

  return n;
}

/**
 * Parse the plural part of a block
 * ```
 * {numBooks, plural, one {book} other {books}}
 *                    ^^^^^^^^^^^^^^^^^^^^^^^^
 * ```
 *
 * Including an optional offset
 * ```
 * {numBooks, plural, offset:1 one {book} other {books}}
 *                    ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
 * ```
 *
 * @param context
 * @param current The token we're preparing
 */
function parsePlural(context: Context, current: PluralToken) {
  const char = get(context);
  if (char === CHAR_CLOSE) {
    throw expected("sub-messages", context);
  }

  skipSeparator(char, context);

  // Get offset if defined
  const offset = parseOffset(context);
  if (offset) {
    current.o = offset;
    skipSpace(context);
  }

  // Parse available options
  current.m = parseSubmessages(context, current, true, true);
  return current;
}

/**
 * Parse the sub-message part of a select block
 * ```
 * {color, select, pink {Pink} other {Not Pink}}
 *                 ^^^^^^^^^^^^^^^^^^^^^^^^^^^^
 * ```
 *
 * @param context
 * @param current The token we're preparing
 */
function parseSelect(context: Context, current: SelectToken) {
  const char = get(context);
  if (char === CHAR_CLOSE) {
    throw expected("sub-messages", context);
  }

  skipSeparator(char, context);

  // Parse available options
  current.m = parseSubmessages(context, current, false, false);
  return current;
}

function parseSimple(context: Context, current: SimpleToken) {
  const char = get(context);
  if (char === CHAR_CLOSE) {
    return current;
  }

  skipSeparator(char, context);

  const format = parseText(context, false);
  if (!format) {
    throw expected("format", context);
  }

  // Since we allow spaces mid-format, we should trim any
  // remaining spaces off the end.
  current.s = [trimEnd(format)];
  return current;
}

/**
 * Parses a block, can be of any type like `{name}` or `{numBooks, plural, one {book} other {books}}`
 *
 * @param context
 * @param parent
 */
function parseElement(context: Context) {
  ++context.i;
  skipSpace(context);

  // Get the variable this block refers to
  const id = readIdentifier(context);
  if (!id) {
    throw expected("placeholder id", context);
  }

  // Let's prepare a simple argument block
  const token: Token = { t: MessageOpType.ARG, v: id } as unknown as Token;

  skipSpace(context);

  // If we're at the end of the block this is a single argument
  const char = get(context);
  if (char === CHAR_CLOSE) {
    ++context.i;
    add(context, token);
    return;
  }

  skipSeparator(char, context);

  // Since we're still in the block, it must have a type
  const type = readIdentifier(context);
  if (!type) {
    throw expected("type", context);
  }

  skipSpace(context);

  // Some types has to be treated specially
  // The rest (date, number ...) will be handled as simple tags
  switch (type) {
    case "plural":
    case "selectordinal":
      token.t = MessageOpType.PLURAL;
      (token as PluralToken).c = type === "plural";
      add(context, token);
      parsePlural(context, token as PluralToken);
      (token as PluralToken).j = context.nextIndex;
      break;

    case "select":
      token.t = MessageOpType.SELECT;
      add(context, token);
      parseSelect(context, token as SelectToken);
      (token as SelectToken).j = context.nextIndex;
      break;

    default:
      token.t = MessageOpType.SIMPLE;
      (token as SimpleToken).f = type;
      parseSimple(context, token as SimpleToken);
      add(context, token);
      break;
  }

  skipSpace(context);

  // At this stage, we have to be at the end of the current block
  if (get(context) !== CHAR_CLOSE) {
    throw expected(String.fromCodePoint(CHAR_CLOSE), context);
  }

  ++context.i;
}

/**
 * Our main loop, will take a string and will dispatch its parsing to various utility functions
 * @param context
 * @param parent
 * @param specialHash
 */
function parseAST(
  context: Context,
  parent: VariableToken,
  specialHash: boolean,
): Token[] {
  while (context.i < context.l) {
    const start = context.i;
    const char = get(context);

    if (char === CHAR_CLOSE) {
      if (!parent) {
        throw unexpected(String.fromCodePoint(char), context.i);
      }
      break;
    }

    // If we're in a 'plural' or 'selectordinal', '#' refers to the parent variable, (plus or minus its offset)
    if (specialHash && char === CHAR_SUB_VAR) {
      ++context.i;
      // We can safely cast here as `specialHash` is only true if we are in a Plural or SelectOrdinal
      // and both have an offset
      add(context, {
        t: MessageOpType.ARG,
        v: parent.v,
        o: (parent as PluralToken).o,
      });
    } else if (char === CHAR_OPEN) {
      // If we see a block start, we send it to `parseElement` and add it to the array if an element was found
      parseElement(context);
    } else {
      // Otherwise it's probably just text, which we add if it was found
      const text = parseText(context, specialHash);
      if (text) {
        add(context, { t: MessageOpType.TEXT, v: text } as TextToken);
      }
    }

    // Infinite Loop Protection
    if (context.i === start) {
      throw unexpected(String.fromCodePoint(char), context.i);
    }
  }

  return context.result;
}

/**
 * Parses a message, returns a renderable token (which most likely contains other tokens)
 * @param message
 */
export default function parse(message: string | number): Token[] {
  const msg = String(message);
  return parseAST(
    { msg, l: msg.length, i: 0, result: [], nextIndex: 0 },
    //eslint-disable-next-line @swissquote/swissquote/@typescript-eslint/ban-ts-comment
    //@ts-ignore
    null,
    false,
  );
}
