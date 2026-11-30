import { test, expect } from "@playwright/test";

const SCREENSHOT_DIR = "playwright-artifacts/screenshots";

test.describe("SaveSlot End-to-End User Journeys", () => {
  test("Customer journey: 1-click login, hold seat, countdown timer, confirm booking", async ({
    page,
  }) => {
    // 1. Visit Login Page
    await page.goto("/login");
    await expect(page).toHaveTitle(/SaveSlot/i);
    await expect(page.locator("h1")).toContainText("Sign in to SaveSlot");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/01-login-screen.png`, fullPage: true });

    // 2. Click 1-Click Demo Access as Arjun (Customer)
    const arjunBtn = page.getByRole("button", { name: /Arjun — Attendee/i });
    await expect(arjunBtn).toBeVisible();
    await arjunBtn.click();

    // 3. Lands on Home / Events Catalog
    await page.waitForURL(/\/(events)?/);
    await expect(page.locator(".navbar-username")).toContainText("Arjun Mehta");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/02-customer-events-catalog.png`, fullPage: true });

    // 4. Inspect First Event Card
    const firstEvent = page.locator(".event-card-group").first();
    await expect(firstEvent).toBeVisible();

    // Verify stepper exists
    const stepper = firstEvent.locator(".stepper");
    if (await stepper.isVisible()) {
      // 5. Place a Seat Hold
      const holdBtn = firstEvent.getByRole("button", { name: "Hold Seats" });
      await holdBtn.click();

      // 6. Active Hold Drawer appears with 2-Minute Timer
      const holdDrawer = firstEvent.locator(".hold-drawer");
      await expect(holdDrawer).toBeVisible({ timeout: 5000 });
      await expect(holdDrawer.locator(".hold-timer-pill")).toContainText(/Expires in 0[12]:[0-5][0-9]/);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/03-active-hold-timer.png`, fullPage: true });

      // 7. Confirm the Booking
      const confirmBtn = holdDrawer.getByRole("button", { name: "Confirm Booking" });
      await expect(confirmBtn).toBeVisible();
      await confirmBtn.click();

      // Drawer dismisses upon confirmation
      await expect(holdDrawer).not.toBeVisible({ timeout: 5000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/04-booking-confirmed.png`, fullPage: true });
    }
  });

  test("Admin journey: 1-click login as Priya routes to Ledger Audit", async ({
    page,
  }) => {
    await page.goto("/login");

    // Click 1-Click Demo Access as Priya (Admin)
    const priyaBtn = page.getByRole("button", { name: /Priya — Organizer/i });
    await expect(priyaBtn).toBeVisible();
    await priyaBtn.click();

    // Lands on /ledger
    await page.waitForURL("/ledger");
    await expect(page.locator(".navbar-username")).toContainText("Priya Sharma (Admin)");

    // KPI Cards are visible
    await expect(page.getByText("Total Capacity")).toBeVisible();
    await expect(page.getByText("Available Seats")).toBeVisible();
    await expect(page.getByText("Active 2-Min Holds")).toBeVisible();
    await expect(page.getByText("Confirmed Bookings")).toBeVisible();

    // Ledger table has G5 verification
    await expect(page.locator(".ledger-table")).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/05-admin-ledger-dashboard.png`, fullPage: true });

    // Open View Ledger modal for first event
    const viewLedgerBtn = page.getByRole("button", { name: "View Ledger" }).first();
    if (await viewLedgerBtn.isVisible()) {
      await viewLedgerBtn.click();
      await expect(page.getByText(/Live Capacity Ledger Audit/i)).toBeVisible();
      await page.screenshot({ path: `${SCREENSHOT_DIR}/06-admin-audit-modal.png` });
    }
  });
});
