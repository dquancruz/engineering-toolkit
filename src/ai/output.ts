/** Cleans and checks what the model answered before it is printed or used. */

/** Removes carriage returns, control and invisible characters (terminal escapes, bidi marks) and an outer code fence. */
export function cleanAnswer(text: string): string {
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[^\P{Cc}\n]|\p{Cf}/gu, "")
    .trim();
  const fenced = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(clean);
  // only an answer that is one fenced block: a description that starts and ends with code keeps its fences
  return fenced && !/^```/m.test(fenced[1]!) ? fenced[1]!.trim() : clean;
}

const HEADER = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()\n]+\))?!?: \S.*$/;

/** Why `message` is not a Conventional Commit, or null when it is one. */
export function conventionalProblem(message: string): string | null {
  const lines = message.split("\n");
  if (!HEADER.test(lines[0] ?? "")) return 'the first line is not "type(scope): description" with a known type';
  if (lines.length > 1 && lines[1] !== "") return "there is no blank line after the first line";
  return null;
}

/**
 * Wraps every `@name` outside code in backticks, so GitHub notifies nobody. Backticks that do not form a
 * code span on their line are escaped, so they cannot pair with the ones added here.
 */
export function neutralizeMentions(markdown: string): string {
  // escaped character | code span | lone backticks | mention
  const token = /(\\.)|(?<!`)(`+)(?!`)(?:.*?[^`])??\2(?!`)|(`+)|(?<![A-Za-z0-9_])@[A-Za-z0-9][A-Za-z0-9-]*(?:\/[A-Za-z0-9](?:[\w.-]*\w)?)?/g;
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence !== null) {
        if (mark && mark[1]!.startsWith(fence) && mark[2]!.trim() === "") fence = null;
        return line;
      }
      if (mark && !(mark[1]!.startsWith("`") && mark[2]!.includes("`"))) {
        fence = mark[1]!;
        return line;
      }
      return line.replace(token, (match: string, escaped?: string, span?: string, lone?: string) => {
        if (escaped !== undefined || span !== undefined) return match;
        if (lone !== undefined) return "\\`".repeat(lone.length);
        return `\`${match}\``;
      });
    })
    .join("\n");
}

export interface PullRequestText {
  title: string;
  body: string;
}

/** First line: title. The rest: description. Null when one of them is missing. */
export function parsePullRequest(answer: string): PullRequestText | null {
  const [first = "", ...rest] = answer.split("\n");
  const title = first.replace(/^#+\s*/, "").trim();
  const body = rest.join("\n").trim();
  if (title === "" || title.length > 256 || body === "") return null;
  return { title: neutralizeMentions(title), body: neutralizeMentions(body) };
}
