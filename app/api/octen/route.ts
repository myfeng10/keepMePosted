import { NextRequest, NextResponse } from "next/server";

type OctenResult = {
  title?: string;
  url?: string;
  highlight?: string;
};

type OctenGroup = {
  query?: string;
  results?: OctenResult[];
};

export async function POST(request: NextRequest) {
  const key = process.env.OCTEN_API_KEY;
  if (!key) {
    return NextResponse.json(
      {
        error:
          "Octen isn’t connected yet. Add OCTEN_API_KEY to the server environment.",
      },
      { status: 503 },
    );
  }

  const body = (await request.json()) as {
    question?: string;
    sessions?: Array<{
      title?: string;
      workspace?: string;
      latestActivity?: string;
      percentFull?: number;
      recentEvents?: Array<{ label?: string }>;
    }>;
    session?: {
      title?: string;
      workspace?: string;
      latestActivity?: string;
      recentEvents?: Array<{ label?: string }>;
    };
  };

  const question = body.question?.trim();
  if (!question) {
    return NextResponse.json(
      { error: "Ask one focused outside-world question." },
      { status: 400 },
    );
  }

  const context = [
    body.sessions?.length &&
      `Observed sessions:\n${body.sessions
        .map(
          (session, index) =>
            `${index + 1}. ${session.title ?? "Untitled"} — ${session.latestActivity ?? "working"} — ${session.percentFull ?? "unknown"}% context — recent: ${(session.recentEvents ?? [])
              .map((event) => event.label)
              .filter(Boolean)
              .join("; ")}`,
        )
        .join("\n")}`,
    body.session?.title && `Task: ${body.session.title}`,
    body.session?.workspace && `Workspace: ${body.session.workspace}`,
    body.session?.latestActivity &&
      `Current activity: ${body.session.latestActivity}`,
    body.session?.recentEvents?.length &&
      `Recent observable events: ${body.session.recentEvents
        .map((event) => event.label)
        .filter(Boolean)
        .join("; ")}`,
  ]
    .filter(Boolean)
    .join("\n");

  const response = await fetch("https://api.octen.ai/broad-search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": key,
    },
    body: JSON.stringify({
      query: `${question}\n\nUse this live working-session context only to make the search more relevant:\n${context}\n\nFind current official guidance, concrete examples, and closely matching first-hand reports. Treat results as leads, not final answers.`,
      max_queries: 3,
      search_options: {
        count: 4,
        time_range: "year",
        highlight: {
          enable: true,
          max_tokens: 180,
        },
        format: "text",
        safesearch: "strict",
      },
    }),
  });

  if (!response.ok) {
    return NextResponse.json(
      { error: `Octen returned ${response.status}.` },
      { status: 502 },
    );
  }

  const payload = (await response.json()) as {
    data?: {
      search_results?: OctenGroup[];
    };
  };
  const seen = new Set<string>();
  const leads = (payload.data?.search_results ?? [])
    .flatMap((group) =>
      (group.results ?? []).map((result) => ({
        ...result,
        angle: group.query,
      })),
    )
    .filter((result) => {
      if (!result.url || !result.title || seen.has(result.url)) return false;
      seen.add(result.url);
      return true;
    })
    .slice(0, 3);

  if (!leads.length) {
    return NextResponse.json({
      answer:
        "I looked outside but didn’t find a close public match. I won’t pretend I did.",
      sources: [],
    });
  }

  const strongest = leads[0];
  const summary = strongest.highlight
    ? strongest.highlight.replace(/\s+/g, " ").trim().slice(0, 280)
    : "It appears closely related to the current session.";
  return NextResponse.json({
    answer: `I found ${leads.length} outside lead${leads.length === 1 ? "" : "s"}. The closest is “${strongest.title}.” ${summary}`,
    sources: leads.map((lead) => ({
      title: lead.title as string,
      url: lead.url as string,
    })),
  });
}
