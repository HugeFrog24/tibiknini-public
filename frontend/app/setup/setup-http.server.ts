export const PRIVATE_JSON = { "cache-control": "no-store" };

export async function setupError(error: unknown) {
  if (error instanceof Response) {
    const detail = error.status < 500 ? (await error.text()).slice(0, 300) : "Setup is temporarily unavailable";
    return Response.json({ detail: detail || "Setup request failed" },
      { status: error.status, headers: PRIVATE_JSON });
  }
  console.error("Setup request failed:", error);
  return Response.json({ detail: "Setup is temporarily unavailable" },
    { status: 503, headers: PRIVATE_JSON });
}
