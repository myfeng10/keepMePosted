import type { Metadata } from "next";
import SessionDashboard from "./session-dashboard";

export const metadata: Metadata = {
  title: "Window Seat — Live agent context",
  description:
    "Zoom from one long-running AI context window out to an army of agents, then talk to a live manager that understands their observable progress.",
};

export default function Home() {
  return <SessionDashboard />;
}
