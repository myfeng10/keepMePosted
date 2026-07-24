import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return NextResponse.json(
      {
        error:
          "Chat Live isn’t connected yet. Add OPENAI_API_KEY to the server environment.",
      },
      { status: 503 },
    );
  }

  const sdp = await request.text();
  if (!sdp.trim()) {
    return NextResponse.json(
      { error: "The browser did not send a WebRTC offer." },
      { status: 400 },
    );
  }

  const session = JSON.stringify({
    type: "realtime",
    model: "gpt-realtime-2.1",
    output_modalities: ["audio"],
    audio: {
      output: { voice: "marin" },
    },
  });
  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", session);

  const response = await fetch("https://api.openai.com/v1/realtime/calls", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "OpenAI-Safety-Identifier": "window-seat-demo-user",
    },
    body: form,
  });
  const responseBody = await response.text();

  if (!response.ok) {
    let detail = "OpenAI could not start the live voice session.";
    try {
      const parsed = JSON.parse(responseBody) as {
        error?: { message?: string };
      };
      detail = parsed.error?.message || detail;
    } catch {
      // Keep the safe generic error when the upstream response is not JSON.
    }
    return NextResponse.json({ error: detail }, { status: response.status });
  }

  return new NextResponse(responseBody, {
    status: 200,
    headers: { "Content-Type": "application/sdp" },
  });
}
