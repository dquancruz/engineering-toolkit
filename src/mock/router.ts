import type { Route } from "./spec.js";

interface Compiled {
  route: Route;
  re: RegExp;
  names: string[];
  /** One character per segment: literal segments sort before templated ones. */
  rank: string;
}

export interface Match {
  route: Route;
  params: Record<string, string>;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const segments = (path: string) => path.split("/").filter((s) => s !== "");

function compile(route: Route): Compiled {
  const names: string[] = [];
  let rank = "";
  const parts = segments(route.template).map((segment) => {
    const pieces = segment.split(/\{([^{}]*)\}/);
    rank += pieces.length === 1 ? "0" : pieces.some((p, i) => i % 2 === 0 && p !== "") ? "1" : "2";
    return pieces
      .map((piece, i) => {
        if (i % 2 === 0) return escape(piece);
        names.push(piece);
        return "([^/]+?)";
      })
      .join("");
  });
  return { route, names, rank, re: new RegExp(`^/${parts.join("/")}$`) };
}

export interface Router {
  /** The route for a path, or the methods the path does accept (empty when no route has it). */
  find(method: string, path: string): Match | { allowed: string[] };
}

export function createRouter(routes: Route[], basePath: string): Router {
  const compiled = routes.map(compile).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const base = segments(basePath);
  return {
    find(method, path) {
      // each segment is decoded on its own, so an encoded "/" never splits one
      const parts = segments(path).map((s) => {
        try {
          return decodeURIComponent(s).replaceAll("/", "%2F");
        } catch {
          return s;
        }
      });
      if (!base.every((s, i) => parts[i] === s)) return { allowed: [] };
      const rest = `/${parts.slice(base.length).join("/")}`;
      const matching = compiled.filter((c) => c.re.test(rest));
      const found =
        matching.find((c) => c.route.method === method) ?? (method === "HEAD" ? matching.find((c) => c.route.method === "GET") : undefined);
      if (!found) return { allowed: [...new Set(matching.map((c) => c.route.method))] };
      const values = found.re.exec(rest)!.slice(1);
      return {
        route: found.route,
        params: Object.fromEntries(found.names.map((name, i) => [name, values[i]!.replaceAll("%2F", "/")])),
      };
    },
  };
}
