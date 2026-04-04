const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

const ADMIN_TOKEN_KEY = "sea_admin_token";
const ADMIN_USER_KEY = "sea_admin_user";

export function saveAdminAuth(token: string, username: string) {
  localStorage.setItem(ADMIN_TOKEN_KEY, token);
  localStorage.setItem(ADMIN_USER_KEY, username);
}

export function getAdminToken(): string | null {
  return localStorage.getItem(ADMIN_TOKEN_KEY);
}

export function getAdminUser(): string | null {
  return localStorage.getItem(ADMIN_USER_KEY);
}

export function clearAdminAuth() {
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  localStorage.removeItem(ADMIN_USER_KEY);
}

async function adminFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const res = await fetch(`${BASE}/api/admin${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Basic ${token}` } : {}),
      ...options.headers,
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data as T;
}

export async function adminLogin(username: string, password: string) {
  const res = await fetch(`${BASE}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Login failed");
  return data as { token: string; username: string };
}

export async function getAdminUsers() {
  return adminFetch<{ id: number; username: string; displayName: string; role: string; createdAt: string }[]>("/users");
}

export async function createAdminUser(data: { username: string; displayName: string; password: string; role: string }) {
  return adminFetch("/users", { method: "POST", body: JSON.stringify(data) });
}

export async function updateAdminUser(id: number, data: { displayName?: string; role?: string; password?: string }) {
  return adminFetch(`/users/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export async function deleteAdminUser(id: number) {
  return adminFetch(`/users/${id}`, { method: "DELETE" });
}

export async function getAdminMessages(user1?: string, user2?: string) {
  const params = new URLSearchParams();
  if (user1) params.set("user1", user1);
  if (user2) params.set("user2", user2);
  return adminFetch<{ id: number; sender: string; receiver: string; message: string; type: string; timestamp: string; fileName: string | null }[]>(
    `/messages?${params.toString()}`
  );
}

export async function deleteAdminMessage(id: number) {
  return adminFetch(`/messages/${id}`, { method: "DELETE" });
}

export async function getAdminContacts() {
  return adminFetch<{ id: number; username: string; contactUsername: string }[]>("/contacts");
}

export async function assignContact(username: string, contactUsername: string) {
  return adminFetch("/contacts", { method: "POST", body: JSON.stringify({ username, contactUsername }) });
}

export async function removeContact(id: number) {
  return adminFetch(`/contacts/${id}`, { method: "DELETE" });
}

export async function getConversations() {
  return adminFetch<{ user1: string; user2: string; lastMessage: string; lastTime: string; count: number }[]>("/conversations");
}

export async function clearConversation(user1: string, user2: string) {
  return adminFetch(`/conversations?user1=${encodeURIComponent(user1)}&user2=${encodeURIComponent(user2)}`, { method: "DELETE" });
}
