/** Replaces `{{name}}` placeholders. An unknown placeholder is an error (it would be a typo in a template). */
export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`Unknown template placeholder: {{${name}}}`);
    return value;
  });
}

/** Placeholder value for a document the project does without: lines that mention it are dropped. */
export const OMITTED = "\u0000omitted\u0000";

/** Removes the template lines that link to a document the project does without. */
export const dropOmitted = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !line.includes(OMITTED))
    .join("\n");
