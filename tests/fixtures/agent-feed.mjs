export const agentFeedResponses = [
  { equals: "/api/agent/jobs", type: "application/json", body: '{"jobs":[]}' },
  {
    equals: "/api/agent/runs",
    type: "application/json",
    body: '{"runs":[],"recent":[],"items":[]}',
  },
];
