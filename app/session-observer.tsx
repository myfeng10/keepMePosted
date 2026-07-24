"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type SessionSource = "codex" | "claude" | "demo";
type EventKind = "message" | "tool" | "reasoning" | "system";

export type RecentEvent = {
  at: string;
  label: string;
  kind: EventKind;
};

export type CategoryTotals = {
  reasoning: number;
  screenshots: number;
  fileReads: number;
  selfTalk: number;
};

export type SessionSnapshot = {
  id: string;
  source: SessionSource;
  filename: string;
  title: string;
  workspace: string;
  modifiedAt: number;
  inWindow: number;
  contextLimit: number;
  turns: number;
  compactions: number;
  categories: CategoryTotals;
  latestActivity: string;
  recentEvents: RecentEvent[];
  lineCount: number;
};

export type LocalFileHandle = {
  name: string;
  getFile: () => Promise<File>;
  live: boolean;
};

export type SessionCandidate = {
  handle: LocalFileHandle;
  snapshot: SessionSnapshot;
  size: number;
};

export type ChatMessage = {
  role: "live" | "user";
  text: string;
  sources?: { title: string; url: string }[];
  streaming?: boolean;
};

type SpeechRecognitionEventLike = {
  results: {
    0?: {
      0?: {
        transcript?: string;
      };
    };
  };
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

declare global {
  interface Window {
    showOpenFilePicker?: (options?: {
      multiple?: boolean;
      types?: Array<{
        description: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<
      Array<{
        name: string;
        getFile: () => Promise<File>;
      }>
    >;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

export const POLL_MS = 1600;

export const DEMO_BASE: SessionSnapshot = {
  id: "demo-four-eaters",
  source: "demo",
  filename: "live-demo-session.jsonl",
  title: "Ship the context observer demo",
  workspace: "context_visualization",
  modifiedAt: Date.now(),
  inWindow: 38600,
  contextLimit: 200000,
  turns: 4,
  compactions: 0,
  categories: {
    reasoning: 6800,
    screenshots: 9400,
    fileReads: 15700,
    selfTalk: 6700,
  },
  latestActivity: "Reading the session stream",
  recentEvents: [
    {
      at: new Date().toISOString(),
      label: "Connected the session observer",
      kind: "system",
    },
    {
      at: new Date().toISOString(),
      label: "Reading the JSONL event stream",
      kind: "tool",
    },
  ],
  lineCount: 42,
};

export function numberShort(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return Math.round(value).toString();
}

function stripMarkup(value: string) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(value: string, length = 94) {
  const clean = stripMarkup(value);
  if (clean.length <= length) return clean;
  return `${clean.slice(0, length - 1).trim()}…`;
}

function estimateTokens(value: unknown) {
  if (typeof value === "string") return Math.max(1, value.length / 4);
  try {
    return Math.max(1, JSON.stringify(value).length / 4);
  } catch {
    return 1;
  }
}

function messageText(entry: Record<string, unknown>) {
  const payload = (entry.payload ?? {}) as Record<string, unknown>;
  if (typeof payload.message === "string") return payload.message;

  const message = (entry.message ?? {}) as Record<string, unknown>;
  const content = message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const block = item as Record<string, unknown>;
        return typeof block.text === "string" ? block.text : "";
      })
      .filter(Boolean)
      .join(" ");
  }

  if (entry.type === "last-prompt" && typeof entry.lastPrompt === "string") {
    return entry.lastPrompt;
  }
  return "";
}

function toolName(entry: Record<string, unknown>) {
  const payload = (entry.payload ?? {}) as Record<string, unknown>;
  if (typeof payload.name === "string") return payload.name;
  const message = (entry.message ?? {}) as Record<string, unknown>;
  if (!Array.isArray(message.content)) return "";
  const toolBlock = message.content.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as Record<string, unknown>).type === "tool_use",
  ) as Record<string, unknown> | undefined;
  return typeof toolBlock?.name === "string" ? toolBlock.name : "";
}

function workspaceName(path: string) {
  const bits = path.split("/").filter(Boolean);
  return bits.at(-1) || "local session";
}

function normalizeCategories(
  weights: CategoryTotals,
  total: number,
): CategoryTotals {
  const safe = {
    reasoning: Math.max(weights.reasoning, 1),
    screenshots: Math.max(weights.screenshots, 1),
    fileReads: Math.max(weights.fileReads, 1),
    selfTalk: Math.max(weights.selfTalk, 1),
  };
  const sum =
    safe.reasoning + safe.screenshots + safe.fileReads + safe.selfTalk;
  return {
    reasoning: Math.round((safe.reasoning / sum) * total),
    screenshots: Math.round((safe.screenshots / sum) * total),
    fileReads: Math.round((safe.fileReads / sum) * total),
    selfTalk: Math.max(
      0,
      total -
        Math.round((safe.reasoning / sum) * total) -
        Math.round((safe.screenshots / sum) * total) -
        Math.round((safe.fileReads / sum) * total),
    ),
  };
}

export function parseJsonl(
  text: string,
  filename: string,
  modifiedAt: number,
): SessionSnapshot {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const entries: Array<Record<string, unknown>> = [];
  for (const line of lines) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") {
        entries.push(value as Record<string, unknown>);
      }
    } catch {
      // Ignore a partially written final JSONL line and retry on the next poll.
    }
  }

  let source: SessionSource = "codex";
  let id = filename.replace(/\.jsonl$/i, "");
  let cwd = "";
  let contextLimit = 200000;
  let inWindow = 0;
  let turns = 0;
  let compactions = 0;
  let firstUser = "";
  let explicitTitle = "";
  let latestActivity = "Waiting for the next event";
  const weights: CategoryTotals = {
    reasoning: 0,
    screenshots: 0,
    fileReads: 0,
    selfTalk: 0,
  };
  const callNames = new Map<string, string>();
  const recentEvents: RecentEvent[] = [];

  const addEvent = (
    entry: Record<string, unknown>,
    label: string,
    kind: EventKind,
  ) => {
    if (!label) return;
    latestActivity = label;
    recentEvents.push({
      at:
        typeof entry.timestamp === "string"
          ? entry.timestamp
          : new Date(modifiedAt).toISOString(),
      label: truncate(label, 108),
      kind,
    });
    if (recentEvents.length > 12) recentEvents.shift();
  };

  for (const entry of entries) {
    const type = typeof entry.type === "string" ? entry.type : "";
    const payload = (entry.payload ?? {}) as Record<string, unknown>;
    const payloadType =
      typeof payload.type === "string" ? payload.type : "";

    if (type === "session_meta") {
      if (typeof payload.id === "string") id = payload.id;
      if (typeof payload.cwd === "string") cwd = payload.cwd;
      continue;
    }

    if (
      type === "assistant" ||
      type === "user" ||
      type === "custom-title" ||
      type === "ai-title"
    ) {
      source = "claude";
      if (typeof entry.sessionId === "string") id = entry.sessionId;
      if (typeof entry.cwd === "string") cwd = entry.cwd;
    }

    if (type === "custom-title" && typeof entry.customTitle === "string") {
      explicitTitle = entry.customTitle;
    }
    if (type === "ai-title" && typeof entry.aiTitle === "string") {
      explicitTitle = entry.aiTitle;
    }

    const isUser =
      (type === "event_msg" && payloadType === "user_message") ||
      type === "user";
    if (isUser) {
      const textValue = messageText(entry);
      if (!firstUser && textValue) firstUser = textValue;
      turns += 1;
      weights.selfTalk += estimateTokens(textValue);
      const images = Array.isArray(payload.images) ? payload.images.length : 0;
      const claudeMessage = (entry.message ?? {}) as Record<string, unknown>;
      const content = claudeMessage.content;
      const imageBlocks = Array.isArray(content)
        ? content.filter(
            (item) =>
              item &&
              typeof item === "object" &&
              (item as Record<string, unknown>).type === "image",
          ).length
        : 0;
      weights.screenshots += (images + imageBlocks) * 7000;
      if (textValue) addEvent(entry, "New direction from the user", "message");
    }

    const isReasoning =
      payloadType === "agent_reasoning" ||
      payloadType === "reasoning" ||
      (type === "response_item" && payloadType === "reasoning");
    if (isReasoning) {
      weights.reasoning += estimateTokens(payload.text ?? payload.summary ?? 80);
      addEvent(entry, "Reasoning through the next move", "reasoning");
    }

    const name = toolName(entry);
    if (name) {
      const callId =
        typeof payload.call_id === "string"
          ? payload.call_id
          : typeof payload.id === "string"
            ? payload.id
            : "";
      if (callId) callNames.set(callId, name);
      const lower = name.toLowerCase();
      const label = lower.includes("test")
        ? "Running checks"
        : lower.includes("read") ||
            lower.includes("view") ||
            lower.includes("open")
          ? "Reading project context"
          : `Using ${name.replace(/^mcp__/, "").replaceAll("_", " ")}`;
      addEvent(entry, label, "tool");
      weights.selfTalk += estimateTokens(payload.arguments ?? 120);
    }

    const isToolOutput =
      payloadType === "function_call_output" ||
      payloadType === "custom_tool_call_output" ||
      (type === "user" &&
        Array.isArray(
          ((entry.message ?? {}) as Record<string, unknown>).content,
        ) &&
        (
          ((entry.message ?? {}) as Record<string, unknown>)
            .content as Array<Record<string, unknown>>
        ).some((item) => item.type === "tool_result"));
    if (isToolOutput) {
      const callId =
        typeof payload.call_id === "string"
          ? payload.call_id
          : typeof entry.parentUuid === "string"
            ? entry.parentUuid
            : "";
      const relatedName = callNames.get(callId) ?? "";
      const output = payload.output ?? entry.toolUseResult ?? entry.message;
      const amount = estimateTokens(output);
      if (
        /read|view|open|fetch|search|list|glob|grep/i.test(relatedName) ||
        !relatedName
      ) {
        weights.fileReads += amount;
      } else {
        weights.selfTalk += amount;
      }
    }

    if (payloadType === "token_count") {
      const info = (payload.info ?? {}) as Record<string, unknown>;
      const last = (info.last_token_usage ?? {}) as Record<string, unknown>;
      if (typeof last.total_tokens === "number") inWindow = last.total_tokens;
      if (typeof info.model_context_window === "number") {
        contextLimit = info.model_context_window;
      }
    }

    if (type === "assistant") {
      const message = (entry.message ?? {}) as Record<string, unknown>;
      const usage = (message.usage ?? {}) as Record<string, unknown>;
      const claudeWindow =
        Number(usage.input_tokens ?? 0) +
        Number(usage.cache_creation_input_tokens ?? 0) +
        Number(usage.cache_read_input_tokens ?? 0) +
        Number(usage.output_tokens ?? 0);
      if (claudeWindow > 0) inWindow = claudeWindow;

      const textValue = messageText(entry);
      if (textValue) {
        weights.selfTalk += estimateTokens(textValue);
        addEvent(entry, truncate(textValue, 88), "message");
      }
    }

    const compactText = `${type} ${payloadType} ${
      typeof entry.subtype === "string" ? entry.subtype : ""
    }`;
    if (/compact_boundary|context_compact|compaction_complete/i.test(compactText)) {
      compactions += 1;
    }
  }

  if (inWindow <= 0) {
    const estimated =
      weights.reasoning +
      weights.screenshots +
      weights.fileReads +
      weights.selfTalk;
    inWindow = Math.min(
      contextLimit * 0.92,
      Math.max(4200, Math.round(estimated)),
    );
  }

  const categories = normalizeCategories(weights, inWindow);
  const derivedTitle =
    explicitTitle ||
    truncate(firstUser, 72) ||
    workspaceName(cwd) ||
    filename.replace(/\.jsonl$/i, "");

  return {
    id,
    source,
    filename,
    title: derivedTitle,
    workspace: workspaceName(cwd),
    modifiedAt,
    inWindow,
    contextLimit,
    turns,
    compactions,
    categories,
    latestActivity,
    recentEvents,
    lineCount: entries.length,
  };
}

function greetingFor(snapshot: SessionSnapshot) {
  const percent = Math.round(
    Math.min(1, snapshot.inWindow / snapshot.contextLimit) * 100,
  );
  return `I’m looking at your context window now. It’s ${percent}% full on turn ${snapshot.turns}. The latest activity is ${snapshot.latestActivity.toLowerCase()}. What’s up?`;
}

function localAnswer(question: string, snapshot: SessionSnapshot) {
  const lower = question.toLowerCase();
  const percent = Math.round(
    Math.min(1, snapshot.inWindow / snapshot.contextLimit) * 100,
  );
  if (/what.*(doing|happening)|status|right now/.test(lower)) {
    return `The session is ${snapshot.latestActivity.toLowerCase()}. It has used ${numberShort(snapshot.inWindow)} of ${numberShort(snapshot.contextLimit)} tokens across ${snapshot.turns} turns.`;
  }
  if (/context|full|window|token/.test(lower)) {
    return `The context window is ${percent}% full. File reads are the largest visible layer at ${numberShort(snapshot.categories.fileReads)} tokens, followed by reasoning at ${numberShort(snapshot.categories.reasoning)}.`;
  }
  if (/stuck|blocked|problem|wrong/.test(lower)) {
    const lastTools = snapshot.recentEvents
      .filter((event) => event.kind === "tool")
      .slice(-2)
      .map((event) => event.label.toLowerCase());
    return lastTools.length
      ? `I don’t see a confirmed blocker yet. The last concrete actions were ${lastTools.join(" and ")}.`
      : "I don’t see a confirmed blocker in the observable event stream yet.";
  }
  return `I can see the live session state, not hidden reasoning. Right now: ${snapshot.latestActivity}. Ask me what is happening, whether the context is full, or whether I should look outside for related work.`;
}

export function sourceLabel(source: SessionSource) {
  if (source === "codex") return "Codex JSONL";
  if (source === "claude") return "Claude JSONL";
  return "Demo stream";
}

export default function SessionObserver() {
  const [candidates, setCandidates] = useState<SessionCandidate[]>([]);
  const [active, setActive] = useState<SessionCandidate | null>(null);
  const [paused, setPaused] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const fallbackInput = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const snapshot = active?.snapshot ?? DEMO_BASE;
  const percentFull = Math.max(
    3,
    Math.min(100, (snapshot.inWindow / snapshot.contextLimit) * 100),
  );
  const categorySum = Math.max(
    1,
    snapshot.categories.reasoning +
      snapshot.categories.screenshots +
      snapshot.categories.fileReads +
      snapshot.categories.selfTalk,
  );
  const layers = useMemo(
    () => [
      {
        key: "self-talk",
        value: snapshot.categories.selfTalk,
        className: "layer-self",
      },
      {
        key: "file reads",
        value: snapshot.categories.fileReads,
        className: "layer-files",
      },
      {
        key: "past reasoning",
        value: snapshot.categories.reasoning,
        className: "layer-reasoning",
      },
      {
        key: "images",
        value: snapshot.categories.screenshots,
        className: "layer-images",
      },
    ],
    [snapshot],
  );

  const loadHandles = useCallback(
    async (handles: LocalFileHandle[]) => {
      setPickerError("");
      const loaded: SessionCandidate[] = [];
      for (const handle of handles) {
        const file = await handle.getFile();
        const text = await file.text();
        loaded.push({
          handle,
          snapshot: parseJsonl(text, file.name, file.lastModified),
          size: file.size,
        });
      }
      loaded.sort(
        (a, b) => b.snapshot.modifiedAt - a.snapshot.modifiedAt,
      );
      setCandidates(loaded);
      if (loaded.length === 1) setActive(loaded[0]);
    },
    [],
  );

  const chooseFiles = useCallback(async () => {
    if (!window.showOpenFilePicker) {
      fallbackInput.current?.click();
      return;
    }
    try {
      const handles = await window.showOpenFilePicker({
        multiple: true,
        types: [
          {
            description: "Agent session JSONL",
            accept: {
              "application/json": [".jsonl"],
              "text/plain": [".jsonl"],
            },
          },
        ],
      });
      await loadHandles(
        handles.map((handle) => ({
          name: handle.name,
          getFile: () => handle.getFile(),
          live: true,
        })),
      );
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        setPickerError("I couldn’t read those files. Try selecting them again.");
      }
    }
  }, [loadHandles]);

  const handleFallbackFiles = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      await loadHandles(
        Array.from(files).map((file) => ({
          name: file.name,
          getFile: async () => file,
          live: false,
        })),
      );
    },
    [loadHandles],
  );

  useEffect(() => {
    if (!active || !active.handle.live || paused) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const file = await active.handle.getFile();
        if (cancelled || file.size === active.size) return;
        const text = await file.text();
        const updated: SessionCandidate = {
          ...active,
          size: file.size,
          snapshot: parseJsonl(text, file.name, file.lastModified),
        };
        setActive(updated);
        setCandidates((current) =>
          current.map((candidate) =>
            candidate.handle === active.handle ? updated : candidate,
          ),
        );
      } catch {
        setPickerError("The live file is temporarily unavailable.");
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, paused]);

  useEffect(() => {
    if (snapshot.source !== "demo" || paused || !active) return;
    const timer = window.setInterval(() => {
      setActive((current) => {
        if (!current || current.snapshot.source !== "demo") return current;
        const next = current.snapshot;
        const delta = 680 + Math.round(Math.random() * 900);
        const keys = [
          "reasoning",
          "screenshots",
          "fileReads",
          "selfTalk",
        ] as const;
        const key = keys[Math.floor(Math.random() * keys.length)];
        const labels = {
          reasoning: "Reconsidering the interaction flow",
          screenshots: "Inspecting the context visualization",
          fileReads: "Reading the implementation",
          selfTalk: "Coordinating the next tool call",
        };
        const updatedSnapshot: SessionSnapshot = {
          ...next,
          modifiedAt: Date.now(),
          inWindow: Math.min(next.contextLimit * 0.96, next.inWindow + delta),
          turns: next.turns + (Math.random() > 0.72 ? 1 : 0),
          lineCount: next.lineCount + 1,
          categories: {
            ...next.categories,
            [key]: next.categories[key] + delta,
          },
          latestActivity: labels[key],
          recentEvents: [
            ...next.recentEvents.slice(-7),
            {
              at: new Date().toISOString(),
              label: labels[key],
              kind: key === "reasoning" ? "reasoning" : "tool",
            },
          ],
        };
        return { ...current, snapshot: updatedSnapshot };
      });
    }, 1350);
    return () => window.clearInterval(timer);
  }, [active, paused, snapshot.source]);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.04;
    utterance.pitch = 0.96;
    window.speechSynthesis.speak(utterance);
  }, []);

  const openChat = useCallback(() => {
    const greeting = greetingFor(snapshot);
    setChatOpen(true);
    setChatMessages([{ role: "live", text: greeting }]);
    window.setTimeout(() => speak(greeting), 120);
  }, [snapshot, speak]);

  const askChat = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || chatBusy) return;
      setChatInput("");
      setChatMessages((messages) => [
        ...messages,
        { role: "user", text: question },
      ]);
      setChatBusy(true);

      const needsOutside =
        /anyone|outside|search|web|common|documentation|docs|example|similar/i.test(
          question,
        );
      try {
        if (needsOutside) {
          const response = await fetch("/api/octen", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question,
              session: {
                title: snapshot.title,
                workspace: snapshot.workspace,
                latestActivity: snapshot.latestActivity,
                recentEvents: snapshot.recentEvents.slice(-5),
              },
            }),
          });
          const result = (await response.json()) as {
            answer?: string;
            sources?: { title: string; url: string }[];
            error?: string;
          };
          if (!response.ok) {
            throw new Error(result.error || "Outside lookup is not connected.");
          }
          const message = result.answer || "I found a few related leads.";
          setChatMessages((messages) => [
            ...messages,
            {
              role: "live",
              text: message,
              sources: result.sources,
            },
          ]);
          speak(message);
        } else {
          const message = localAnswer(question, snapshot);
          await new Promise((resolve) => window.setTimeout(resolve, 380));
          setChatMessages((messages) => [
            ...messages,
            { role: "live", text: message },
          ]);
          speak(message);
        }
      } catch (error) {
        const message = `${(error as Error).message} I can still talk about the live session itself.`;
        setChatMessages((messages) => [
          ...messages,
          { role: "live", text: message },
        ]);
        speak(message);
      } finally {
        setChatBusy(false);
      }
    },
    [chatBusy, snapshot, speak],
  );

  const submitChat = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      void askChat(chatInput);
    },
    [askChat, chatInput],
  );

  const toggleListening = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Recognition = window.webkitSpeechRecognition;
    if (!Recognition) {
      setChatMessages((messages) => [
        ...messages,
        {
          role: "live",
          text: "Voice input isn’t available in this browser, but you can type below.",
        },
      ]);
      return;
    }
    const recognition = new Recognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) void askChat(transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, [askChat, listening]);

  const useDemo = useCallback(() => {
    const handle: LocalFileHandle = {
      name: DEMO_BASE.filename,
      getFile: async () =>
        new File([], DEMO_BASE.filename, { type: "application/json" }),
      live: false,
    };
    setActive({ handle, snapshot: { ...DEMO_BASE }, size: 0 });
  }, []);

  return (
    <main className="observer-shell">
      <input
        ref={fallbackInput}
        className="sr-only"
        type="file"
        accept=".jsonl,application/json,text/plain"
        multiple
        onChange={(event) => void handleFallbackFiles(event.target.files)}
      />

      {!active && (
        <section className="session-gate" aria-labelledby="session-gate-title">
          <div className="gate-kicker">
            <span className="live-pip" />
            Window Seat
          </div>
          <h1 id="session-gate-title">Choose a working session</h1>
          <p>
            Select one or more Codex or Claude <code>.jsonl</code> files. Your
            browser reads them locally; the selected live file is checked for
            new events every {POLL_MS / 1000} seconds.
          </p>
          <div className="gate-actions">
            <button className="primary-button" type="button" onClick={chooseFiles}>
              Choose JSONL files
            </button>
            <button className="ghost-button" type="button" onClick={useDemo}>
              Run the demo stream
            </button>
          </div>
          {pickerError && <p className="error-copy">{pickerError}</p>}

          {candidates.length > 0 && (
            <div className="session-list" aria-label="Available sessions">
              {candidates.map((candidate) => (
                <button
                  key={`${candidate.snapshot.id}-${candidate.snapshot.filename}`}
                  className="session-card"
                  type="button"
                  onClick={() => setActive(candidate)}
                >
                  <span className="session-card-topline">
                    <span>{sourceLabel(candidate.snapshot.source)}</span>
                    <span>
                      {new Date(
                        candidate.snapshot.modifiedAt,
                      ).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                  </span>
                  <strong>{candidate.snapshot.title}</strong>
                  <span className="session-card-meta">
                    {candidate.snapshot.workspace} · {candidate.snapshot.turns}{" "}
                    turns · {numberShort(candidate.snapshot.inWindow)} tokens
                  </span>
                </button>
              ))}
            </div>
          )}
          <p className="privacy-note">
            Session contents stay in this browser. Only an explicit outside
            lookup sends the current question and a short session summary.
          </p>
        </section>
      )}

      {active && (
        <>
          <header className="observer-header">
            <div>
              <p className="eyebrow">
                Context engineering · observing a working session
              </p>
              <h1>
                Context window{" "}
                <span>/ the four things that quietly fill it</span>
              </h1>
            </div>
            <div className="header-actions">
              <button
                className="utility-button"
                type="button"
                onClick={() => setPaused((value) => !value)}
              >
                {paused ? "resume" : "pause"}
              </button>
              <button
                className="utility-button"
                type="button"
                onClick={() => {
                  setActive(null);
                  setChatOpen(false);
                }}
              >
                switch session
              </button>
              <button
                className="live-button"
                type="button"
                onClick={openChat}
              >
                <span className="live-pip" />
                connect Chat Live
              </button>
            </div>
          </header>

          <section className="metric-strip" aria-label="Session metrics">
            <span>
              IN WINDOW <b>{numberShort(snapshot.inWindow)}</b> /{" "}
              {numberShort(snapshot.contextLimit)}
            </span>
            <span>
              TURN <b>{snapshot.turns}</b>
            </span>
            <span>
              COMPACTIONS <b>{snapshot.compactions}</b>
            </span>
            <span>
              LISTENING{" "}
              <b className={paused ? "muted" : ""}>
                {paused ? "paused" : active.handle.live ? `${POLL_MS / 1000}s` : "demo"}
              </b>
            </span>
          </section>

          <section className="visual-stage" aria-label="Live context visualization">
            <div className="stat-block stat-reasoning">
              <span className="stat-icon icon-reasoning" aria-hidden="true" />
              <p>PAST REASONING</p>
              <b>
                {numberShort(snapshot.categories.reasoning)} ·{" "}
                {Math.round(
                  (snapshot.categories.reasoning / categorySum) * 100,
                )}
                %
              </b>
            </div>

            <div className="stat-block stat-images">
              <span className="stat-icon icon-images" aria-hidden="true" />
              <p>IMAGES / SCREENSHOTS</p>
              <b>
                {numberShort(snapshot.categories.screenshots)} ·{" "}
                {Math.round(
                  (snapshot.categories.screenshots / categorySum) * 100,
                )}
                %
              </b>
            </div>

            <div className="stat-block stat-files">
              <span className="stat-icon icon-files" aria-hidden="true" />
              <p>PAST FILE READS</p>
              <b>
                {numberShort(snapshot.categories.fileReads)} ·{" "}
                {Math.round(
                  (snapshot.categories.fileReads / categorySum) * 100,
                )}
                %
              </b>
            </div>

            <div className="stat-block stat-self">
              <span className="stat-icon icon-self" aria-hidden="true" />
              <p>SELF-TALK</p>
              <b>
                {numberShort(snapshot.categories.selfTalk)} ·{" "}
                {Math.round(
                  (snapshot.categories.selfTalk / categorySum) * 100,
                )}
                %
              </b>
            </div>

            <div className="branch branch-nw" />
            <div className="branch branch-ne" />
            <div className="branch branch-sw" />
            <div className="branch branch-se" />

            <div className="context-circle">
              <div className="circle-label">CONTEXT WINDOW</div>
              <div
                className="context-fill"
                style={{ height: `${percentFull}%` }}
              >
                {layers.map((layer) => (
                  <div
                    key={layer.key}
                    className={`context-layer ${layer.className}`}
                    style={{
                      height: `${Math.max(4, (layer.value / categorySum) * 100)}%`,
                    }}
                  >
                    <span>
                      {layer.key.toUpperCase()} {numberShort(layer.value)}
                    </span>
                  </div>
                ))}
              </div>
              <div
                className="fill-line"
                style={{ bottom: `${percentFull}%` }}
              >
                <span>{Math.round(percentFull)}%</span>
              </div>
              <div className="agent-dot">
                <span />
                <b>AGENT</b>
              </div>
            </div>

            <div className="activity-caption" aria-live="polite">
              <span className="activity-pulse" />
              <div>
                <small>NOW</small>
                <p>{snapshot.latestActivity}</p>
              </div>
            </div>
          </section>

          <footer className="observer-footer">
            <span>
              {sourceLabel(snapshot.source)} · {snapshot.workspace}
            </span>
            <span>
              {snapshot.lineCount.toLocaleString()} observed events · updated{" "}
              {new Date(snapshot.modifiedAt).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
          </footer>

          {chatOpen && (
            <aside className="chat-panel" aria-label="Chat Live">
              <div className="chat-header">
                <div>
                  <p>
                    <span className="live-pip" /> CHAT LIVE
                  </p>
                  <small>watching this session</small>
                </div>
                <button
                  type="button"
                  aria-label="Close Chat Live"
                  onClick={() => setChatOpen(false)}
                >
                  ×
                </button>
              </div>

              <div className="chat-state">
                <span>{Math.round(percentFull)}% context</span>
                <span>turn {snapshot.turns}</span>
                <span>{snapshot.source}</span>
              </div>

              <div className="chat-messages" aria-live="polite">
                {chatMessages.map((message, index) => (
                  <div
                    className={`chat-message ${message.role}`}
                    key={`${message.role}-${index}`}
                  >
                    <p>{message.text}</p>
                    {message.sources && message.sources.length > 0 && (
                      <div className="source-list">
                        {message.sources.map((source) => (
                          <a
                            key={source.url}
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {source.title}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {chatBusy && (
                  <div className="chat-thinking">
                    <i />
                    <i />
                    <i />
                  </div>
                )}
              </div>

              <form className="chat-form" onSubmit={submitChat}>
                <button
                  className={`mic-button ${listening ? "listening" : ""}`}
                  type="button"
                  aria-label={listening ? "Stop listening" : "Ask by voice"}
                  onClick={toggleListening}
                >
                  {listening ? "●" : "⌁"}
                </button>
                <input
                  value={chatInput}
                  onChange={(event) => setChatInput(event.target.value)}
                  placeholder="Ask what’s happening…"
                  aria-label="Message Chat Live"
                />
                <button
                  className="send-button"
                  type="submit"
                  disabled={!chatInput.trim() || chatBusy}
                >
                  send
                </button>
              </form>
              <button
                className="outside-prompt"
                type="button"
                onClick={() =>
                  void askChat(
                    "Has anyone else encountered something similar? Look outside.",
                  )
                }
              >
                Ask Octen to look outside ↗
              </button>
            </aside>
          )}
        </>
      )}
    </main>
  );
}
