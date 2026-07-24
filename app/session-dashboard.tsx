"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChatMessage,
  DEMO_BASE,
  LocalFileHandle,
  POLL_MS,
  SessionCandidate,
  SessionSnapshot,
  numberShort,
  parseJsonl,
  sourceLabel,
} from "./session-observer";

const DEMO_SESSIONS: SessionSnapshot[] = [
  {
    ...DEMO_BASE,
    id: "demo-observer",
    filename: "context-observer.jsonl",
    title: "Build the multi-session observer",
    workspace: "context_visualization",
    inWindow: 82400,
    turns: 14,
    categories: {
      reasoning: 15400,
      screenshots: 18600,
      fileReads: 35100,
      selfTalk: 13300,
    },
    latestActivity: "Connecting the JSONL session stream",
  },
  {
    ...DEMO_BASE,
    id: "demo-research",
    filename: "research-agent.jsonl",
    title: "Research current context-management patterns",
    workspace: "research",
    inWindow: 132800,
    turns: 22,
    categories: {
      reasoning: 28600,
      screenshots: 4800,
      fileReads: 72900,
      selfTalk: 26500,
    },
    latestActivity: "Comparing first-hand sources",
    recentEvents: [
      {
        at: new Date().toISOString(),
        label: "Broad search returned three evidence groups",
        kind: "tool",
      },
      {
        at: new Date().toISOString(),
        label: "Comparing first-hand sources",
        kind: "reasoning",
      },
    ],
  },
  {
    ...DEMO_BASE,
    id: "demo-implementation",
    filename: "implementation-agent.jsonl",
    title: "Implement and verify the live dashboard",
    workspace: "web-app",
    inWindow: 57400,
    turns: 9,
    categories: {
      reasoning: 9600,
      screenshots: 12200,
      fileReads: 24100,
      selfTalk: 11500,
    },
    latestActivity: "Running the production build",
    recentEvents: [
      {
        at: new Date().toISOString(),
        label: "Updated the session dashboard",
        kind: "tool",
      },
      {
        at: new Date().toISOString(),
        label: "Running the production build",
        kind: "tool",
      },
    ],
  },
];

function percentFor(snapshot: SessionSnapshot) {
  return Math.max(
    2,
    Math.min(100, (snapshot.inWindow / snapshot.contextLimit) * 100),
  );
}

function realtimeInstructions(sessions: SessionSnapshot[]) {
  const state = sessions.map((session) => ({
    title: session.title,
    workspace: session.workspace,
    source: session.source,
    context: `${Math.round(percentFor(session))}%`,
    tokens: session.inWindow,
    turns: session.turns,
    now: session.latestActivity,
    recentObservableEvents: session.recentEvents
      .slice(-4)
      .map((event) => event.label),
  }));
  return `You are Chat Live, the calm mission commander observing an army of long-running coding agents.
You help the user understand and manage progress without making them read the raw logs.
Report only observable session state. Never claim to see hidden chain-of-thought or private reasoning.
Be conversational, decisive, and short: usually 1–3 sentences.
When first connected, greet the user with "I'm looking across your agent army now," then identify the session most likely to need attention and why.
If the user asks what other people, teams, docs, or the outside world are doing, call look_outside_with_octen. Do not use that tool for questions answerable from the observed sessions.

CURRENT OBSERVABLE SESSION STATE:
${JSON.stringify(state)}`;
}

function managerAnswer(question: string, sessions: SessionSnapshot[]) {
  const lower = question.toLowerCase();
  const ordered = [...sessions].sort(
    (a, b) => percentFor(b) - percentFor(a),
  );
  if (/which|attention|worried|fullest|priority/.test(lower)) {
    const busiest = ordered[0];
    return `Watch “${busiest.title}” first. Its context is ${Math.round(percentFor(busiest))}% full, and it is currently ${busiest.latestActivity.toLowerCase()}.`;
  }
  if (/what.*(doing|happening)|status|update|report/.test(lower)) {
    return sessions
      .map(
        (session) =>
          `${session.title}: ${session.latestActivity.toLowerCase()} (${Math.round(percentFor(session))}% context).`,
      )
      .join(" ");
  }
  if (/compare|difference/.test(lower) && sessions.length >= 2) {
    const [first, second] = ordered;
    return `“${first.title}” is carrying ${numberShort(first.inWindow)} tokens, versus ${numberShort(second.inWindow)} in “${second.title}.” The first session is currently ${first.latestActivity.toLowerCase()}, while the second is ${second.latestActivity.toLowerCase()}.`;
  }
  if (/done|finish|complete/.test(lower)) {
    const likelyDone = sessions.filter((session) =>
      /complete|done|finished|passed/i.test(session.latestActivity),
    );
    return likelyDone.length
      ? `${likelyDone.map((session) => `“${session.title}”`).join(" and ")} look complete from the observable event stream.`
      : "None of the observed sessions has emitted a clear completion signal yet.";
  }
  return `I can report across all ${sessions.length} sessions using their observable plans, tools, messages, and context usage. Ask for a status report, which session needs attention, or a comparison.`;
}

function makeDemoCandidates() {
  return DEMO_SESSIONS.map((snapshot) => {
    const handle: LocalFileHandle = {
      name: snapshot.filename,
      getFile: async () =>
        new File([], snapshot.filename, { type: "application/json" }),
      live: false,
    };
    return {
      handle,
      snapshot: { ...snapshot, modifiedAt: Date.now() },
      size: 0,
    };
  });
}

function SessionMonitorCard({
  candidate,
  compareSelected,
  compareMode,
  onToggleCompare,
}: {
  candidate: SessionCandidate;
  compareSelected: boolean;
  compareMode: boolean;
  onToggleCompare: () => void;
}) {
  const snapshot = candidate.snapshot;
  const percent = percentFor(snapshot);
  const total = Math.max(
    1,
    snapshot.categories.reasoning +
      snapshot.categories.screenshots +
      snapshot.categories.fileReads +
      snapshot.categories.selfTalk,
  );
  const layers = [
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
      key: "reasoning",
      value: snapshot.categories.reasoning,
      className: "layer-reasoning",
    },
    {
      key: "images",
      value: snapshot.categories.screenshots,
      className: "layer-images",
    },
  ];

  return (
    <article
      className={`monitor-card ${compareSelected ? "compare-selected" : ""} ${compareMode ? "compare-card" : ""}`}
    >
      <header className="monitor-card-header">
        <div>
          <p>
            <span className="live-pip" />
            {sourceLabel(snapshot.source)}
          </p>
          <h2>{snapshot.title}</h2>
          <small>{snapshot.workspace}</small>
        </div>
        <button
          type="button"
          className="compare-toggle"
          aria-pressed={compareSelected}
          onClick={onToggleCompare}
        >
          {compareSelected ? "selected" : "compare"}
        </button>
      </header>

      <div className="monitor-metrics">
        <span>
          <b>{numberShort(snapshot.inWindow)}</b> /{" "}
          {numberShort(snapshot.contextLimit)}
        </span>
        <span>turn {snapshot.turns}</span>
        <span>{Math.round(percent)}% full</span>
      </div>

      <div className="mini-visual-stage">
        <div className="mini-stat mini-stat-reasoning">
          <span>PAST REASONING</span>
          <b>{numberShort(snapshot.categories.reasoning)}</b>
        </div>
        <div className="mini-stat mini-stat-images">
          <span>IMAGES</span>
          <b>{numberShort(snapshot.categories.screenshots)}</b>
        </div>
        <div className="mini-stat mini-stat-files">
          <span>FILE READS</span>
          <b>{numberShort(snapshot.categories.fileReads)}</b>
        </div>
        <div className="mini-stat mini-stat-self">
          <span>SELF-TALK</span>
          <b>{numberShort(snapshot.categories.selfTalk)}</b>
        </div>

        <div className="mini-branch mini-branch-nw" />
        <div className="mini-branch mini-branch-ne" />
        <div className="mini-branch mini-branch-sw" />
        <div className="mini-branch mini-branch-se" />

        <div className="mini-context-circle">
          <span className="mini-circle-label">CONTEXT WINDOW</span>
          <div className="context-fill" style={{ height: `${percent}%` }}>
            {layers.map((layer) => (
              <div
                key={layer.key}
                className={`context-layer ${layer.className}`}
                style={{
                  height: `${Math.max(3, (layer.value / total) * 100)}%`,
                }}
              />
            ))}
          </div>
          <div className="fill-line" style={{ bottom: `${percent}%` }}>
            <span>{Math.round(percent)}%</span>
          </div>
          <div className="agent-dot mini-agent">
            <span />
            <b>AGENT</b>
          </div>
        </div>
      </div>

      <div className="monitor-now">
        <span className="activity-pulse" />
        <div>
          <small>NOW</small>
          <p>{snapshot.latestActivity}</p>
        </div>
      </div>

      <ol className="event-tail">
        {snapshot.recentEvents.slice(-3).reverse().map((event, index) => (
          <li key={`${event.at}-${index}`}>
            <span>{event.kind}</span>
            <p>{event.label}</p>
          </li>
        ))}
      </ol>
    </article>
  );
}

export default function SessionDashboard() {
  const [candidates, setCandidates] = useState<SessionCandidate[]>([]);
  const [chosenIds, setChosenIds] = useState<string[]>([]);
  const [monitored, setMonitored] = useState<SessionCandidate[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareMode, setCompareMode] = useState(false);
  const [viewMode, setViewMode] = useState<"focus" | "army">("focus");
  const [paused, setPaused] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [discovering, setDiscovering] = useState(true);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<
    "idle" | "connecting" | "connected" | "error"
  >("idle");
  const [realtimeError, setRealtimeError] = useState("");
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const monitoredRef = useRef<SessionCandidate[]>([]);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const toolCallsRef = useRef<Set<string>>(new Set());
  const snapshotsRef = useRef<SessionSnapshot[]>([]);

  const snapshots = useMemo(
    () => monitored.map((candidate) => candidate.snapshot),
    [monitored],
  );
  const visibleSessions =
    compareMode && compareIds.length === 2
      ? monitored.filter((candidate) =>
          compareIds.includes(candidate.snapshot.id),
        )
      : monitored;
  const aggregateTokens = snapshots.reduce(
    (sum, snapshot) => sum + snapshot.inWindow,
    0,
  );
  const highestPercent = snapshots.length
    ? Math.max(...snapshots.map(percentFor))
    : 0;
  const focusCandidate = monitored[0];
  const hasDemoSessions = monitored.some(
    (candidate) => candidate.snapshot.source === "demo",
  );

  useEffect(() => {
    monitoredRef.current = monitored;
    snapshotsRef.current = monitored.map((candidate) => candidate.snapshot);
  }, [monitored]);

  const loadHandles = useCallback(async (handles: LocalFileHandle[]) => {
    setPickerError("");
    const loaded = (
      await Promise.allSettled(
        handles.map(async (handle): Promise<SessionCandidate> => {
          const file = await handle.getFile();
          return {
            handle,
            snapshot: parseJsonl(
              await file.text(),
              file.name,
              file.lastModified,
            ),
            size: file.size,
          };
        }),
      )
    )
      .filter(
        (result): result is PromiseFulfilledResult<SessionCandidate> =>
          result.status === "fulfilled",
      )
      .map((result) => result.value);
    loaded.sort((a, b) => b.snapshot.modifiedAt - a.snapshot.modifiedAt);
    setCandidates(loaded);
    setChosenIds([]);
  }, []);

  const discoverSessions = useCallback(async () => {
    setDiscovering(true);
    setPickerError("");
    try {
      let response = await fetch("/api/local-sessions", { cache: "no-store" });
      if (!response.ok) {
        response = await fetch("/api/sessions", { cache: "no-store" });
      }
      const payload = (await response.json()) as {
        sessions?: Array<{
          id: string;
          filename: string;
          source: "codex";
          modifiedAt: number;
          size: number;
          readUrl?: string;
        }>;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "Session discovery failed.");
      }
      const sessions = payload.sessions || [];
      if (!sessions.length) {
        setCandidates([]);
        setPickerError(
          payload.error ||
            "No recent JSONL sessions were found on this machine.",
        );
        return;
      }
      await loadHandles(
        sessions.map((session) => ({
          name: session.filename,
          getFile: async () => {
            const result = await fetch(
              session.readUrl ||
                `/api/sessions?id=${encodeURIComponent(session.id)}`,
              { cache: "no-store" },
            );
            if (!result.ok) {
              const error = (await result.json()) as { error?: string };
              throw new Error(error.error || "Session could not be read.");
            }
            return new File([await result.text()], session.filename, {
              type: "application/x-ndjson",
              lastModified: Number(
                result.headers.get("x-session-modified") || session.modifiedAt,
              ),
            });
          },
          live: true,
        })),
      );
    } catch (error) {
      setCandidates([]);
      setPickerError(
        (error as Error).message ||
          "I couldn’t read the local session history.",
      );
    } finally {
      setDiscovering(false);
    }
  }, [loadHandles]);

  useEffect(() => {
    const timer = window.setTimeout(() => void discoverSessions(), 0);
    return () => window.clearTimeout(timer);
  }, [discoverSessions]);

  const startMonitoring = useCallback(() => {
    const selected = candidates.filter((candidate) =>
      chosenIds.includes(candidate.snapshot.id),
    );
    if (!selected.length) return;
    setMonitored(selected);
    setCompareIds(selected.slice(0, 2).map((item) => item.snapshot.id));
    setViewMode("focus");
    window.requestAnimationFrame(() =>
      window.scrollTo({ top: 0, behavior: "smooth" }),
    );
  }, [candidates, chosenIds]);

  const loadDemo = useCallback(() => {
    const demos = makeDemoCandidates();
    setCandidates(demos);
    setChosenIds(demos.map((candidate) => candidate.snapshot.id));
  }, []);

  useEffect(() => {
    if (!monitored.length || paused) return;
    let cancelled = false;
    const poll = async () => {
      const current = monitoredRef.current;
      const updated = await Promise.all(
        current.map(async (candidate) => {
          if (!candidate.handle.live) return candidate;
          try {
            const file = await candidate.handle.getFile();
            if (file.size === candidate.size) return candidate;
            return {
              ...candidate,
              size: file.size,
              snapshot: parseJsonl(
                await file.text(),
                file.name,
                file.lastModified,
              ),
            };
          } catch {
            return candidate;
          }
        }),
      );
      if (!cancelled) setMonitored(updated);
    };
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [monitored.length, paused]);

  useEffect(() => {
    if (!hasDemoSessions || paused) {
      return;
    }
    const timer = window.setInterval(() => {
      setMonitored((current) =>
        current.map((candidate, index) => {
          if (candidate.snapshot.source !== "demo") return candidate;
          const snapshot = candidate.snapshot;
          const delta = 520 + Math.round(Math.random() * 760);
          const keys = [
            "reasoning",
            "screenshots",
            "fileReads",
            "selfTalk",
          ] as const;
          const key = keys[(snapshot.lineCount + index) % keys.length];
          const activity = [
            "Reasoning through a decision",
            "Inspecting the latest visual state",
            "Reading another project file",
            "Coordinating with a sub-agent",
          ][(snapshot.lineCount + index) % 4];
          return {
            ...candidate,
            snapshot: {
              ...snapshot,
              modifiedAt: Date.now(),
              inWindow: Math.min(
                snapshot.contextLimit * 0.97,
                snapshot.inWindow + delta,
              ),
              turns: snapshot.turns + (Math.random() > 0.8 ? 1 : 0),
              lineCount: snapshot.lineCount + 1,
              categories: {
                ...snapshot.categories,
                [key]: snapshot.categories[key] + delta,
              },
              latestActivity: activity,
              recentEvents: [
                ...snapshot.recentEvents.slice(-7),
                {
                  at: new Date().toISOString(),
                  label: activity,
                  kind: key === "reasoning" ? "reasoning" : "tool",
                },
              ],
            },
          };
        }),
      );
    }, 1450);
    return () => window.clearInterval(timer);
  }, [hasDemoSessions, paused]);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.04;
    utterance.pitch = 0.96;
    window.speechSynthesis.speak(utterance);
  }, []);

  const sendRealtimeEvent = useCallback((event: unknown) => {
    const channel = dataChannelRef.current;
    if (channel?.readyState === "open") {
      channel.send(JSON.stringify(event));
      return true;
    }
    return false;
  }, []);

  const runOctenTool = useCallback(
    async (call: { call_id: string; arguments?: string }) => {
      if (toolCallsRef.current.has(call.call_id)) return;
      toolCallsRef.current.add(call.call_id);
      let question = "Find useful outside perspective for these live sessions.";
      try {
        const args = JSON.parse(call.arguments || "{}") as { question?: string };
        if (args.question?.trim()) question = args.question.trim();
      } catch {
        // The default question is safe if the model emits malformed arguments.
      }

      let output: unknown;
      try {
        const response = await fetch("/api/octen", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question,
            sessions: monitoredRef.current.map(({ snapshot }) => ({
              title: snapshot.title,
              workspace: snapshot.workspace,
              latestActivity: snapshot.latestActivity,
              percentFull: Math.round(percentFor(snapshot)),
              recentEvents: snapshot.recentEvents.slice(-4),
            })),
          }),
        });
        output = await response.json();
      } catch {
        output = { error: "Octen lookup failed." };
      }

      sendRealtimeEvent({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: call.call_id,
          output: JSON.stringify(output),
        },
      });
      sendRealtimeEvent({ type: "response.create" });
    },
    [sendRealtimeEvent],
  );

  const handleRealtimeEvent = useCallback(
    (event: MessageEvent<string>) => {
      try {
        const message = JSON.parse(event.data) as {
          type?: string;
          delta?: string;
          transcript?: string;
          response?: {
            output?: Array<{
              type?: string;
              name?: string;
              call_id?: string;
              arguments?: string;
            }>;
          };
          error?: { message?: string };
        };
        if (
          message.type === "response.output_audio_transcript.delta" &&
          message.delta
        ) {
          setChatMessages((messages) => {
            const last = messages[messages.length - 1];
            if (last?.role === "live" && last.streaming) {
              return [
                ...messages.slice(0, -1),
                { ...last, text: `${last.text}${message.delta}` },
              ];
            }
            return [
              ...messages,
              { role: "live", text: message.delta || "", streaming: true },
            ];
          });
        }
        if (message.type === "response.output_audio_transcript.done") {
          setChatMessages((messages) =>
            messages.map((item) =>
              item.streaming ? { ...item, streaming: false } : item,
            ),
          );
        }
        if (message.type === "conversation.item.input_audio_transcription.completed" && message.transcript) {
          setChatMessages((messages) => [
            ...messages,
            { role: "user", text: message.transcript || "" },
          ]);
        }
        if (message.type === "response.done") {
          for (const item of message.response?.output || []) {
            if (
              item.type === "function_call" &&
              item.name === "look_outside_with_octen" &&
              item.call_id
            ) {
              void runOctenTool({
                call_id: item.call_id,
                arguments: item.arguments,
              });
            }
          }
        }
        if (message.type === "error") {
          setRealtimeError(message.error?.message || "Chat Live reported an error.");
          setRealtimeStatus("error");
        }
      } catch {
        // Ignore non-JSON data channel messages.
      }
    },
    [runOctenTool],
  );

  const disconnectRealtime = useCallback(() => {
    dataChannelRef.current?.close();
    peerRef.current?.getSenders().forEach((sender) => sender.track?.stop());
    peerRef.current?.close();
    dataChannelRef.current = null;
    peerRef.current = null;
    audioRef.current = null;
    setRealtimeStatus("idle");
  }, []);

  const openChat = useCallback(async () => {
    setChatOpen(true);
    setRealtimeError("");
    if (realtimeStatus === "connected" || realtimeStatus === "connecting") {
      return;
    }
    setRealtimeStatus("connecting");
    setChatMessages([
      { role: "live", text: "Connecting to your live session commander…" },
    ]);

    try {
      const peer = new RTCPeerConnection();
      peerRef.current = peer;
      const audio = document.createElement("audio");
      audio.autoplay = true;
      audioRef.current = audio;
      peer.ontrack = (event) => {
        audio.srcObject = event.streams[0];
      };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      peer.addTrack(stream.getTracks()[0]);
      const channel = peer.createDataChannel("oai-events");
      dataChannelRef.current = channel;
      channel.addEventListener("message", handleRealtimeEvent);
      channel.addEventListener("open", () => {
        setRealtimeStatus("connected");
        setChatMessages([]);
        channel.send(
          JSON.stringify({
            type: "session.update",
            session: {
              type: "realtime",
              model: "gpt-realtime-2.1",
              instructions: realtimeInstructions(monitoredRef.current.map((item) => item.snapshot)),
              audio: {
                input: {
                  transcription: { model: "gpt-4o-mini-transcribe" },
                },
                output: { voice: "marin" },
              },
              tools: [
                {
                  type: "function",
                  name: "look_outside_with_octen",
                  description:
                    "Search current external sources with Octen when the user explicitly asks how other people, teams, docs, or public examples handle a similar situation.",
                  parameters: {
                    type: "object",
                    properties: {
                      question: {
                        type: "string",
                        description: "The focused outside-world question to search.",
                      },
                    },
                    required: ["question"],
                  },
                },
              ],
              tool_choice: "auto",
            },
          }),
        );
        channel.send(
          JSON.stringify({
            type: "response.create",
            response: {
              instructions:
                "Greet the user now as the commander of their agent army. Mention the fullest session and its current observable activity.",
            },
          }),
        );
      });
      channel.addEventListener("close", () => setRealtimeStatus("idle"));

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const response = await fetch("/api/realtime", {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
      });
      if (!response.ok) {
        const contentType = response.headers.get("content-type") || "";
        const detail = contentType.includes("application/json")
          ? ((await response.json()) as { error?: string }).error
          : await response.text();
        throw new Error(detail || "Could not start Chat Live.");
      }
      await peer.setRemoteDescription({
        type: "answer",
        sdp: await response.text(),
      });
    } catch (error) {
      disconnectRealtime();
      const message =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone access is required for Chat Live."
          : (error as Error).message;
      setRealtimeError(message);
      setRealtimeStatus("error");
      const fallback = `${message} The typed session manager still works below.`;
      setChatMessages([{ role: "live", text: fallback }]);
    }
  }, [disconnectRealtime, handleRealtimeEvent, realtimeStatus]);

  useEffect(() => {
    if (realtimeStatus !== "connected") return;
    const timer = window.setInterval(() => {
      sendRealtimeEvent({
        type: "session.update",
        session: {
          type: "realtime",
          instructions: realtimeInstructions(snapshotsRef.current),
        },
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [realtimeStatus, sendRealtimeEvent]);

  useEffect(() => () => disconnectRealtime(), [disconnectRealtime]);

  const askChat = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || chatBusy) return;
      setChatInput("");
      setChatMessages((messages) => [
        ...messages,
        { role: "user", text: question },
      ]);
      if (realtimeStatus === "connected") {
        sendRealtimeEvent({
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: question }],
          },
        });
        sendRealtimeEvent({ type: "response.create" });
        return;
      }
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
              sessions: snapshots.map((snapshot) => ({
                title: snapshot.title,
                workspace: snapshot.workspace,
                latestActivity: snapshot.latestActivity,
                percentFull: Math.round(percentFor(snapshot)),
                recentEvents: snapshot.recentEvents.slice(-4),
              })),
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
            { role: "live", text: message, sources: result.sources },
          ]);
          speak(message);
        } else {
          const message = managerAnswer(question, snapshots);
          await new Promise((resolve) => window.setTimeout(resolve, 360));
          setChatMessages((messages) => [
            ...messages,
            { role: "live", text: message },
          ]);
          speak(message);
        }
      } catch (error) {
        const message = `${(error as Error).message} I can still manage and report on the live sessions themselves.`;
        setChatMessages((messages) => [
          ...messages,
          { role: "live", text: message },
        ]);
        speak(message);
      } finally {
        setChatBusy(false);
      }
    },
    [chatBusy, realtimeStatus, sendRealtimeEvent, snapshots, speak],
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
          text: "Voice input isn’t available here, but you can type below.",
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

  const toggleCompare = useCallback((id: string) => {
    setCompareIds((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= 2) return [current[1], id];
      return [...current, id];
    });
  }, []);

  return (
    <main className="observer-shell dashboard-shell">
      {!monitored.length && (
        <section className="session-gate" aria-labelledby="session-gate-title">
          <div className="gate-kicker">
            <span className="live-pip" />
            Window Seat · multi-agent observer
          </div>
          <h1 id="session-gate-title">Choose the sessions to manage</h1>
          <p>
            Window Seat reads recent Codex tasks from{" "}
            <code>~/.codex/sessions</code>. Select the ones you want in the
            control room.
          </p>
          <div className="gate-actions">
            <button
              className="primary-button"
              type="button"
              disabled={discovering}
              onClick={() => void discoverSessions()}
            >
              {discovering ? "Finding sessions…" : "Refresh recent sessions"}
            </button>
            <button className="ghost-button" type="button" onClick={loadDemo}>
              Use demo sessions
            </button>
          </div>
          {pickerError && <p className="error-copy">{pickerError}</p>}

          {candidates.length > 0 && (
            <>
              <div className="session-list" aria-label="Available sessions">
                {candidates.map((candidate) => {
                  const selected = chosenIds.includes(candidate.snapshot.id);
                  return (
                    <button
                      key={`${candidate.snapshot.id}-${candidate.snapshot.filename}`}
                      className={`session-card ${selected ? "selected" : ""}`}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        setChosenIds((current) =>
                          current.includes(candidate.snapshot.id)
                            ? current.filter(
                                (id) => id !== candidate.snapshot.id,
                              )
                            : [...current, candidate.snapshot.id],
                        )
                      }
                    >
                      <span className="session-card-topline">
                        <span>
                          <i className="selection-dot" />
                          {sourceLabel(candidate.snapshot.source)}
                        </span>
                        <span>
                          {Math.round(percentFor(candidate.snapshot))}% full
                        </span>
                      </span>
                      <strong>{candidate.snapshot.title}</strong>
                      <span className="session-card-meta">
                        {candidate.snapshot.workspace} ·{" "}
                        {candidate.snapshot.turns} turns ·{" "}
                        {numberShort(candidate.snapshot.inWindow)} tokens ·{" "}
                        {new Date(
                          candidate.snapshot.modifiedAt,
                        ).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                className="start-monitoring"
                type="button"
                disabled={!chosenIds.length}
                onClick={startMonitoring}
              >
                Start monitoring {chosenIds.length} session
                {chosenIds.length === 1 ? "" : "s"} →
              </button>
            </>
          )}
          <p className="privacy-note">
            Reading the local session history automatically. Chat Live receives
            only the reduced status of the sessions you select.
          </p>
        </section>
      )}

      {monitored.length > 0 && viewMode === "focus" && focusCandidate && (
        <section className="focus-reveal" aria-label="Focused session">
          <div className="focus-reveal-top">
            <div>
              <p className="eyebrow">One long-running task · live context</p>
              <h1>
                Start with one agent <span>/ see what it’s carrying</span>
              </h1>
            </div>
            <button
              className="utility-button"
              type="button"
              onClick={() => setMonitored([])}
            >
              change sessions
            </button>
          </div>
          <div className="focus-card-wrap">
            <SessionMonitorCard
              candidate={focusCandidate}
              compareSelected={false}
              compareMode
              onToggleCompare={() => undefined}
            />
          </div>
          <div className="zoom-out-rail">
            <p>
              This is one context window. Your real work is happening across{" "}
              <b>{monitored.length} agents.</b>
            </p>
            <button
              className="zoom-out-button"
              type="button"
              onClick={() => {
                setViewMode("army");
                window.requestAnimationFrame(() =>
                  window.scrollTo({ top: 0, behavior: "smooth" }),
                );
              }}
            >
              <span>−</span> Zoom out to the agent army
            </button>
          </div>
        </section>
      )}

      {monitored.length > 0 && viewMode === "army" && (
        <>
          <header className="control-header">
            <div>
              <p className="eyebrow">
                Context engineering · multi-session control room
              </p>
              <h1>
                Session observer <span>/ {monitored.length} agents working</span>
              </h1>
            </div>
            <div className="header-actions">
              <button
                className="utility-button"
                type="button"
                onClick={() => setPaused((value) => !value)}
              >
                {paused ? "resume all" : "pause view"}
              </button>
              <button
                className="utility-button"
                type="button"
                onClick={() => setCompareMode((value) => !value)}
                disabled={compareIds.length !== 2}
              >
                {compareMode ? "show all" : `compare ${compareIds.length}/2`}
              </button>
              <button
                className="utility-button"
                type="button"
                onClick={() => {
                  disconnectRealtime();
                  setMonitored([]);
                  setCompareMode(false);
                  setChatOpen(false);
                }}
              >
                change sessions
              </button>
              <button
                className={`live-button ${realtimeStatus === "connected" ? "connected" : ""}`}
                type="button"
                onClick={() => void openChat()}
              >
                <span className="live-pip" />
                {realtimeStatus === "connected"
                  ? "Chat Live connected"
                  : realtimeStatus === "connecting"
                    ? "connecting…"
                    : "connect Chat Live"}
              </button>
            </div>
          </header>

          <section className="control-metrics" aria-label="Control room metrics">
            <div>
              <small>SESSIONS</small>
              <b>{snapshots.length}</b>
            </div>
            <div>
              <small>OBSERVED CONTEXT</small>
              <b>{numberShort(aggregateTokens)}</b>
            </div>
            <div>
              <small>FULLEST WINDOW</small>
              <b>{Math.round(highestPercent)}%</b>
            </div>
            <div>
              <small>MODE</small>
              <b>{compareMode ? "SIDE BY SIDE" : paused ? "PAUSED" : "LIVE"}</b>
            </div>
          </section>

          <section
            className={`session-dashboard ${compareMode ? "comparison-view" : ""}`}
            aria-label={
              compareMode ? "Side-by-side session comparison" : "Session dashboard"
            }
          >
            {visibleSessions.map((candidate) => (
              <SessionMonitorCard
                key={candidate.snapshot.id}
                candidate={candidate}
                compareSelected={compareIds.includes(candidate.snapshot.id)}
                compareMode={compareMode}
                onToggleCompare={() => toggleCompare(candidate.snapshot.id)}
              />
            ))}
          </section>

          <footer className="dashboard-footer">
            <span>
              {paused
                ? "Observer paused"
                : `Listening for updates every ${POLL_MS / 1000} seconds`}
            </span>
            <span>
              Choose any two session cards, then open the side-by-side view
            </span>
          </footer>

          {chatOpen && (
            <aside className="chat-panel manager-panel" aria-label="Chat Live">
              <div className="chat-header">
                <div>
                  <p>
                    <span className="live-pip" /> CHAT LIVE · MANAGER
                  </p>
                  <small>watching all {snapshots.length} sessions</small>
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
                <span>{snapshots.length} agents</span>
                <span>{numberShort(aggregateTokens)} tokens</span>
                <span>{Math.round(highestPercent)}% max</span>
              </div>
              {realtimeError && (
                <p className="realtime-error">{realtimeError}</p>
              )}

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

              <div className="manager-shortcuts">
                <button
                  type="button"
                  onClick={() =>
                    void askChat("Give me a status report across all sessions.")
                  }
                >
                  status report
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void askChat("Which session needs my attention first?")
                  }
                >
                  needs attention?
                </button>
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
                  placeholder="Ask about all sessions…"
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
                    "Look outside: are other teams managing large multi-agent sessions in a similar way?",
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
