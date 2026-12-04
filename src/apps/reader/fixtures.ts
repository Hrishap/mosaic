// Source: design/source/AppPdf.dc.html renderVals(). Static sample content; no PDF is read.
export const FILE = "pulse-v2-design.pdf";
export const BYLINE = "DevPulse engineering · 18 November 2026";
export const DIAGRAM = "Diagram: clients call the gateway, which routes to version two of the pulse service";

export const PAGES = [
  { title: "Pulse API v2 migration", p1: "The repository pulse endpoint moves under a versioned prefix so that score semantics can change without breaking current clients.", p2: "Clients keep the same response shape. The gateway serves both versions until 15 December, then removes the v1 route." },
  { title: "What changes", p1: "The path becomes /v2/repos/{repoId}/pulse. The score field may exceed 100 before clients clamp it. Error codes are unchanged.", p2: "Tests that assert the old path will fail until they are updated. This is intended: it finds callers that were missed." },
  { title: "Rollout", p1: "Week one moves internal clients. Week two moves the public dashboard. Week three watches for remaining v1 traffic.", p2: "Rollback is a gateway rule change. No stored data is migrated." },
] as const;
