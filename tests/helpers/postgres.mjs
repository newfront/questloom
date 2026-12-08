// Postgres 18 for tests, in a throwaway Docker container (Testcontainers). Shared by the Vitest
// global setup and the online end-to-end test.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

/** Points Testcontainers at the active Docker context (Colima, Docker Desktop, …) if DOCKER_HOST is unset. */
function useDockerContext() {
  if (!process.env.DOCKER_HOST)
    try {
      const host = execFileSync(
        "docker",
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      if (host) process.env.DOCKER_HOST = host;
    } catch {}
  // Colima runs Docker in a VM, so Ryuk (Testcontainers' cleanup container) must mount the VM's socket.
  if (process.env.DOCKER_HOST?.includes("/.colima/"))
    process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";
}

/**
 * Starts Postgres 18 and returns its URL, or null (with a warning) when Docker isn't available.
 * Set QUESTLOOM_TEST_DATABASE_URL to use an existing database instead.
 */
export async function startPostgres() {
  const given = process.env.QUESTLOOM_TEST_DATABASE_URL;
  if (given) return { url: given, stop: async () => {} };
  useDockerContext();
  try {
    const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
    // A fresh password per run: the container lives for one test run, so nothing needs to know it
    // beyond the URL that Testcontainers hands back.
    const container = await new PostgreSqlContainer("postgres:18")
      .withDatabase("questloom")
      .withUsername("questloom")
      .withPassword(randomBytes(18).toString("base64url"))
      .start();
    return { url: container.getConnectionUri(), stop: () => container.stop() };
  } catch (e) {
    console.warn(`\n[questloom] No Docker, so the game-server tests are skipped: ${e.message}\n`);
    return null;
  }
}
