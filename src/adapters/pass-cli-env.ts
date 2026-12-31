const INHERITED = ["PATH", "HOME", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"];

/**
 * Whole environment of pass-cli. Its session lives in `sessionDir`, never in the user's own
 * directory: the adapter runs `logout --force`, which would log them out.
 */
export const createPassCliEnv = (
  env: Record<string, string | undefined>,
  sessionDir: string,
): Record<string, string> => ({
  ...Object.fromEntries(
    INHERITED.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])),
  ),
  PROTON_PASS_SESSION_DIR: sessionDir,
  // The kernel keyring is not available in a container.
  PROTON_PASS_KEY_PROVIDER: "fs",
  PROTON_PASS_DISABLE_TELEMETRY: "1",
});
