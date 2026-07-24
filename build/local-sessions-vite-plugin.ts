import type { Plugin } from "vite";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";

const root = () => resolve(homedir(), ".codex", "sessions");

function encodeId(relativePath: string) {
  return Buffer.from(relativePath).toString("base64url");
}

function pathForId(id: string) {
  const base = root();
  const fullPath = resolve(base, Buffer.from(id, "base64url").toString("utf8"));
  if (!fullPath.startsWith(`${base}${sep}`) || !fullPath.endsWith(".jsonl")) {
    throw new Error("Invalid Codex session path.");
  }
  return fullPath;
}

async function walk(directory = root()) {
  const sessions: Array<{
    id: string;
    source: "codex";
    filename: string;
    modifiedAt: number;
    size: number;
    readUrl: string;
  }> = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return sessions;
  }
  await Promise.all(
    entries.map(async (entry) => {
      const fullPath = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        sessions.push(...(await walk(fullPath)));
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        try {
          const info = await stat(fullPath);
          const id = encodeId(relative(root(), fullPath));
          sessions.push({
            id,
            source: "codex",
            filename: entry.name,
            modifiedAt: info.mtimeMs,
            size: info.size,
            readUrl: `/api/local-sessions?id=${encodeURIComponent(id)}`,
          });
        } catch {
          // Session changed while discovery was running.
        }
      }
    }),
  );
  return sessions;
}

function json(
  response: {
    statusCode: number;
    setHeader: (name: string, value: string) => void;
    end: (body?: string) => void;
  },
  status: number,
  value: unknown,
) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(value));
}

export function localSessions(): Plugin {
  return {
    name: "window-seat-local-codex-sessions",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || "/", "http://window-seat.local");
        if (url.pathname !== "/api/local-sessions") {
          next();
          return;
        }
        const id = url.searchParams.get("id");
        if (id) {
          try {
            const fullPath = pathForId(id);
            const [content, info] = await Promise.all([
              readFile(fullPath, "utf8"),
              stat(fullPath),
            ]);
            response.statusCode = 200;
            response.setHeader(
              "Content-Type",
              "application/x-ndjson; charset=utf-8",
            );
            response.setHeader("Cache-Control", "no-store");
            response.setHeader("X-Session-Modified", String(info.mtimeMs));
            response.end(content);
          } catch (error) {
            json(response, 404, { error: (error as Error).message });
          }
          return;
        }
        const sessions = (await walk())
          .sort((a, b) => b.modifiedAt - a.modifiedAt)
          .slice(0, 10);
        json(response, 200, {
          sessions,
          watchedFolders: ["~/.codex/sessions"],
        });
      });
    },
  };
}
