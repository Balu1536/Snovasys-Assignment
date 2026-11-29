import http from "k6/http";
import { check, sleep } from "k6";

// Configurable target URL: pass via -e TARGET_URL=https://your-app.vercel.app
const BASE_URL = __ENV.TARGET_URL || "http://localhost:3000";

export const options = {
  scenarios: {
    flash_sale_spike: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "5s", target: 20 },   // Warm-up to 20 users
        { duration: "10s", target: 50 },  // Spike to 50 concurrent virtual users
        { duration: "5s", target: 0 },    // Cool-down
      ],
      gracefulRampDown: "2s",
    },
  },
  thresholds: {
    // 95% of requests should complete within 500ms
    http_req_duration: ["p(95)<500"],
    // Zero unhandled 500 internal server errors allowed
    "http_req_failed{status:500}": ["rate==0"],
  },
};

export default function () {
  // 1. Authenticate virtual user (creates or retrieves customer session)
  const authRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      email: "arjun.mehta@example.in",
      password: "DemoPass123!",
    }),
    { headers: { "Content-Type": "application/json" } }
  );

  const authSuccess = check(authRes, {
    "Login succeeded (200)": (r) => r.status === 200,
  });

  if (!authSuccess) {
    sleep(1);
    return;
  }

  // 2. Fetch live events list to pick the target event
  const eventsRes = http.get(`${BASE_URL}/api/events`);
  const eventsCheck = check(eventsRes, {
    "Fetch events OK (200)": (r) => r.status === 200,
  });

  if (!eventsCheck) {
    sleep(1);
    return;
  }

  let eventId;
  try {
    const data = JSON.parse(eventsRes.body);
    if (data.events && data.events.length > 0) {
      // Pick first active event
      eventId = data.events[0].id;
    }
  } catch (e) {
    // parse failed
  }

  if (!eventId) {
    sleep(1);
    return;
  }

  // 3. Concurrent seat hold blast (Simulate competing for 1 seat)
  const holdRes = http.post(
    `${BASE_URL}/api/holds`,
    JSON.stringify({ eventId, seatCount: 1 }),
    { headers: { "Content-Type": "application/json" } }
  );

  // Core Concurrency Gate G1 Assertion:
  // Must return EITHER 201 Created (Seat held) OR 409 Conflict (Seats sold out)
  // NEVER 500 Internal Error (Race condition/constraint crash)
  check(holdRes, {
    "Valid concurrency outcome (201 or 409)": (r) =>
      r.status === 201 || r.status === 409,
    "No server 500 errors": (r) => r.status !== 500,
  });

  sleep(0.5);
}
