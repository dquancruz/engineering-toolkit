import { isRecord, visible } from "../text.js";
import { UsageError } from "../errors.js";

/** A problem of the specification or of the options; the server does not start. */
export class MockError extends UsageError {}

/** The value a local reference (`#/a/b`) points to. Nothing outside the document is ever read or downloaded. */
export function pointer(document: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) {
    throw new MockError(`"$ref": "${visible(ref)}" is not supported: only references inside the file ("#/...") are read.`);
  }
  let node: unknown = document;
  for (const raw of ref.slice(2).split("/")) {
    let key = raw;
    try {
      key = decodeURIComponent(raw);
    } catch {
      // not percent-encoded: used as written
    }
    key = key.replaceAll("~1", "/").replaceAll("~0", "~");
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, key)) {
      throw new MockError(`"$ref": "${visible(ref)}" does not exist in the file.`);
    }
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** Follows a chain of references until an object that is not one. */
export function deref(document: unknown, node: unknown): Record<string, unknown> {
  const seen = new Set<string>();
  while (isRecord(node) && typeof node["$ref"] === "string") {
    const ref = node["$ref"];
    if (seen.has(ref)) throw new MockError(`"$ref": "${visible(ref)}" refers to itself.`);
    seen.add(ref);
    node = pointer(document, ref);
  }
  return isRecord(node) ? node : {};
}
