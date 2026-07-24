import { NextRequest, NextResponse } from "next/server";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import { readdir, readFile, stat } from "node:fs/promises";

export const runtime = "nodejs";

type SessionSource = "codex";

type SessionRoot = {
  source: SessionSource;
  path: string;
};

type SessionListItem = {
  id: string;
  source: SessionSource;
  filename: string;
  modifiedAt: number;
  size: number;
};

function sessionRoots(): SessionRoot[] {
  const home = homedir();
  return [
    { source: "codex", path: resolve(home, ".codex", "sessions") },
  ];
}

function encodeSessionId(source: SessionSource, relativePath: string) {
  return Buffer.from(JSON.stringify({ source, relativePath })).toString(
    "base64url",
  );
}

function decodeSessionId(id: string) {
  const parsed = JSON.parse(
    Buffer.from(id, "base64url").toString("utf8"),
  ) as {
    source?: SessionSource;
    relativePath?: string;
  };
  if (
    parsed.source !== "codex" ||
    !parsed.relativePath
  ) {
    throw new Error("Invalid session identifier.");
  }
  return {
    source: parsed.source,
    relativePath: parsed.relativePath,
  };
}

async function walkJsonl(root: SessionRoot, directory = root.path) {
  const found: SessionListItem[] = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return found;
  }

  await Promise.all(
    entries.map(async (entry) => {
      const fullPath = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        found.push(...(await walkJsonl(root, fullPath)));
        return;
      }
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) return;
      try {
        const info = await stat(fullPath);
        const relativePath = relative(root.path, fullPath);
        found.push({
          id: encodeSessionId(root.source, relativePath),
          source: root.source,
          filename: entry.name,
          modifiedAt: info.mtimeMs,
          size: info.size,
        });
      } catch {
        // A session can disappear between directory enumeration and stat.
      }
    }),
  );
  return found;
}

function resolveSessionPath(id: string) {
  const decoded = decodeSessionId(id);
  const root = sessionRoots().find(
    (candidate) => candidate.source === decoded.source,
  );
  if (!root) throw new Error("Unknown session source.");
  const fullPath = resolve(root.path, decoded.relativePath);
  if (fullPath !== root.path && !fullPath.startsWith(`${root.path}${sep}`)) {
    throw new Error("Session path is outside the allowed history folders.");
  }
  if (!fullPath.endsWith(".jsonl")) {
    throw new Error("Only JSONL session files can be read.");
  }
  return fullPath;
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (id) {
    try {
      const fullPath = resolveSessionPath(id);
      const [content, info] = await Promise.all([
        readFile(fullPath, "utf8"),
        stat(fullPath),
      ]);
      return new NextResponse(content, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Session-Modified": String(info.mtimeMs),
        },
      });
    } catch (error) {
      return NextResponse.json(
        { error: (error as Error).message || "Session could not be read." },
        { status: 404 },
      );
    }
  }

  try {
    const roots = sessionRoots();
    const sessions = (await Promise.all(roots.map((root) => walkJsonl(root))))
      .flat()
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, 10);
    return NextResponse.json(
      {
        sessions,
        watchedFolders: ["~/.codex/sessions"],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        sessions: [],
        watchedFolders: ["~/.codex/sessions"],
        error:
          "Local session folders are unavailable on this server. Run Window Seat on the machine that owns the sessions.",
      },
      { status: 200 },
    );
  }
}
