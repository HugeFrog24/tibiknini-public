export class AccountWriteError extends Error {
  constructor(public status: number, public fields: Record<string, string>) {
    super(fields.detail || "Account request failed");
  }
}

async function writeAccount(path: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AccountWriteError(response.status, data);
  return data;
}

export function registerAccount(body: Record<string, unknown>) {
  return writeAccount("/account/register", "POST", body);
}

export function updateAccount(body: Record<string, unknown>) {
  return writeAccount("/account/me", "PATCH", body);
}

export async function deleteAccount(password: string): Promise<void> {
  const response = await fetch("/account/me", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new AccountWriteError(response.status, data);
  }
}

export async function uploadProfileImage(file: File): Promise<{ image: string }> {
  const form = new FormData();
  form.append("image", file);
  const response = await fetch("/account/me/image", {
    method: "POST",
    credentials: "same-origin",
    body: form,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AccountWriteError(response.status, data);
  return data;
}

export async function deleteProfileImage(): Promise<void> {
  const response = await fetch("/account/me/image", {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new AccountWriteError(response.status, data);
  }
}
