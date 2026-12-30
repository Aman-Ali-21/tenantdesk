import { EnvValidationError, getEnv } from "./lib/env";

try {
  getEnv();
} catch (error) {
  if (!(error instanceof EnvValidationError)) throw error;
  // The logger needs a valid environment, so write directly. This message never contains values.
  console.error(error.message);
  process.exit(1);
}
