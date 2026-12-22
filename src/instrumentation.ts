import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") (await import("./lib/telemetry")).measureRequests();
}

/** Every page, action or route that threw. Expected refusals are handled by the forms and don't come here. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") await (await import("./lib/telemetry")).recordError(error, request, context);
};
