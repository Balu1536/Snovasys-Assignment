import autocannon from "autocannon";

async function runAutocannonStress() {
  const targetUrl = process.env.TARGET_URL || "http://localhost:3000";
  console.log(`=== SaveSlot HTTP Stress Test (Autocannon) ===`);
  console.log(`Target: ${targetUrl}`);

  // 1. Authenticate to obtain a valid customer session cookie
  console.log("Authenticating test user...");
  let cookieHeader = "";
  try {
    const authRes = await fetch(`${targetUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "arjun.mehta@example.in",
        password: "DemoPass123!",
      }),
    });

    if (!authRes.ok) {
      console.error(`Login failed with status ${authRes.status}. Ensure server is running at ${targetUrl}`);
      process.exit(1);
    }

    const setCookie = authRes.headers.get("set-cookie");
    if (setCookie) {
      cookieHeader = setCookie.split(";")[0];
    }
  } catch (err) {
    console.error(`Cannot connect to target server at ${targetUrl}. Is it running?`, err);
    process.exit(1);
  }

  // 2. Fetch event to obtain target event ID
  console.log("Fetching event catalog...");
  const eventsRes = await fetch(`${targetUrl}/api/events`, {
    headers: { Cookie: cookieHeader },
  });
  const eventsData = await eventsRes.json();
  const event = eventsData.events?.[0];

  if (!event) {
    console.error("No events found to stress test. Run npm run db:seed first.");
    process.exit(1);
  }

  console.log(`Target Event: "${event.name}" (ID: ${event.id}, Available: ${event.available_seats})`);
  console.log("Blasting endpoint POST /api/holds with 50 concurrent connections for 10 seconds...\n");

  // 3. Run Autocannon
  const result = await autocannon({
    url: `${targetUrl}/api/holds`,
    connections: 50,
    duration: 10,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieHeader,
    },
    body: JSON.stringify({
      eventId: event.id,
      seatCount: 1,
    }),
  });

  console.log("\n--- Autocannon Benchmark Results ---");
  console.log(`Total Requests:      ${result.requests.total}`);
  console.log(`Average Req/Sec:     ${result.requests.average.toFixed(1)}`);
  console.log(`p50 Latency:         ${result.latency.p50} ms`);
  console.log(`p90 Latency:         ${result.latency.p90} ms`);
  console.log(`p99 Latency:         ${result.latency.p99} ms`);
  console.log(`2xx Responses:       ${result["2xx"]} (Successful seat holds)`);
  console.log(`4xx Responses:       ${result["4xx"]} (Graceful oversell rejections - 409 Conflict)`);
  console.log(`5xx Errors:          ${result["5xx"]} (Server crashes/race conditions)`);

  if (result["5xx"] > 0) {
    console.error("\n❌ FAILED: Detected 5xx server errors under concurrency!");
    process.exit(1);
  } else {
    console.log("\n✔ SUCCESS: Zero 5xx errors under 50 concurrent connections! Engine locked safely.");
  }
}

runAutocannonStress().catch((err) => {
  console.error("Autocannon test failed:", err);
  process.exit(1);
});
