import { useState, useEffect, useCallback } from "react";
import {
  getAdminUsers, createAdminUser, updateAdminUser, deleteAdminUser,
  getAdminMessages, deleteAdminMessage, getAdminContacts, assignContact,
  removeContact, getConversations, clearConversation, clearAdminAuth
} from "@/lib/adminApi";

type User = { id: number; username: string; displayName: string; role: string; createdAt: string };
type Message = { id: number; sender: string; receiver: string; message: string; type: string; timestamp: string; fileName: string | null; editedAt?: string | null; deletedAt?: string | null };
type Contact = { id: number; username: string; contactUsername: string };
type Conversation = { user1: string; user2: string; lastMessage: string; lastTime: string; count: number };
type Tab = "users" | "contacts" | "conversations" | "messages";

const ROLE_COLORS: Record<string, string> = {
  admin: "#7c3aed",
  tutor: "#0891b2",
  student: "#059669",
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  tutor: "Tutor",
  student: "Student",
};

function RoleBadge({ role }: { role: string }) {
  return (
    <span style={{ background: ROLE_COLORS[role] || "#475569", color: "#fff", borderRadius: 20, padding: "2px 10px", fontSize: 12, fontWeight: 600 }}>
      {ROLE_LABELS[role] || role}
    </span>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
      <div style={{ background: "#1e293b", borderRadius: 16, padding: 28, width: "100%", maxWidth: 440, border: "1px solid #334155", boxShadow: "0 25px 50px rgba(0,0,0,0.5)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h3 style={{ color: "#f1f5f9", margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h3>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: 20, cursor: "pointer" }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputStyle: React.CSSProperties = { width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #334155", background: "#0f172a", color: "#f1f5f9", fontSize: 14, outline: "none", boxSizing: "border-box" };
const labelStyle: React.CSSProperties = { display: "block", color: "#94a3b8", fontSize: 12, fontWeight: 500, marginBottom: 4 };
const btnPrimary: React.CSSProperties = { padding: "9px 18px", borderRadius: 8, border: "none", background: "linear-gradient(135deg,#3b82f6,#8b5cf6)", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" };
const btnDanger: React.CSSProperties = { padding: "6px 12px", borderRadius: 6, border: "none", background: "#991b1b", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" };
const btnSecondary: React.CSSProperties = { padding: "6px 12px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", fontSize: 12, fontWeight: 600, cursor: "pointer" };

export default function AdminDashboard({ adminUser, onLogout }: { adminUser: string; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>("users");
  const [users, setUsers] = useState<User[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedConvo, setSelectedConvo] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [showAddUser, setShowAddUser] = useState(false);
  const [showEditUser, setShowEditUser] = useState<User | null>(null);
  const [showAssignContact, setShowAssignContact] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", displayName: "", password: "", role: "student" });
  const [editUser, setEditUser] = useState({ displayName: "", role: "", password: "" });
  const [assignForm, setAssignForm] = useState({ username: "", contactUsername: "" });

  const fetchUsers = useCallback(async () => { setUsers(await getAdminUsers()); }, []);
  const fetchContacts = useCallback(async () => { setContacts(await getAdminContacts()); }, []);
  const fetchConversations = useCallback(async () => { setConversations(await getConversations()); }, []);

  useEffect(() => {
    setError("");
    setLoading(true);
    const load = async () => {
      try {
        await fetchUsers();
        if (tab === "contacts") { await fetchContacts(); }
        else if (tab === "conversations") await fetchConversations();
        else if (tab === "messages" && selectedConvo) {
          const msgs = await getAdminMessages(selectedConvo.user1, selectedConvo.user2);
          setMessages(msgs);
        }
      } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
      finally { setLoading(false); }
    };
    load();
  }, [tab, selectedConvo, fetchUsers, fetchContacts, fetchConversations]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      await createAdminUser(newUser);
      setShowAddUser(false);
      setNewUser({ username: "", displayName: "", password: "", role: "student" });
      await fetchUsers();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleUpdateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!showEditUser) return;
    try {
      const payload: Record<string, string> = {};
      if (editUser.displayName) payload.displayName = editUser.displayName;
      if (editUser.role) payload.role = editUser.role;
      if (editUser.password) payload.password = editUser.password;
      await updateAdminUser(showEditUser.id, payload);
      setShowEditUser(null);
      await fetchUsers();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleDeleteUser(id: number) {
    if (!confirm("Delete this user? This cannot be undone.")) return;
    try { await deleteAdminUser(id); await fetchUsers(); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleDeleteMessage(id: number) {
    if (!confirm("Delete this message?")) return;
    try {
      await deleteAdminMessage(id);
      setMessages(prev => prev.filter(m => m.id !== id));
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleClearConversation(user1: string, user2: string) {
    const name1 = getDisplayName(user1);
    const name2 = getDisplayName(user2);
    if (!confirm(`Delete ALL messages between ${name1} and ${name2}? This cannot be undone.`)) return;
    try {
      await clearConversation(user1, user2);
      setMessages([]);
      await fetchConversations();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleAssignContact(e: React.FormEvent) {
    e.preventDefault();
    try {
      await assignContact(assignForm.username, assignForm.contactUsername);
      setShowAssignContact(false);
      setAssignForm({ username: "", contactUsername: "" });
      await fetchContacts();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  async function handleRemoveContact(id: number) {
    if (!confirm("Remove this contact assignment?")) return;
    try { await removeContact(id); await fetchContacts(); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : "Error"); }
  }

  function handleLogout() { clearAdminAuth(); onLogout(); }

  function getDisplayName(identifier: string): string {
    const found = users.find(u => u.username === identifier || String(u.id) === identifier);
    return found ? found.displayName : identifier;
  }

  function getUsername(identifier: string): string {
    const found = users.find(u => u.username === identifier || String(u.id) === identifier);
    return found ? found.username : identifier;
  }

  function getMediaUrl(url: string): string {
    if (!url) return url;
    if (url.startsWith("http")) return url;
    return `${window.location.origin}${url}`;
  }

  function getDownloadUrl(url: string, fileName?: string): string {
    const base = getMediaUrl(url);
    const sep = base.includes("?") ? "&" : "?";
    const params = `download=1${fileName ? `&name=${encodeURIComponent(fileName)}` : ""}`;
    return `${base}${sep}${params}`;
  }

  function renderTextWithLinks(text: string) {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    return parts.map((part, i) => {
      if (urlRegex.test(part)) {
        urlRegex.lastIndex = 0;
        return (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noreferrer"
            style={{ color: "#60a5fa", textDecoration: "underline", wordBreak: "break-all" }}
          >
            {part}
          </a>
        );
      }
      return <span key={i}>{part}</span>;
    });
  }

  function AdminMediaPreview({ msg }: { msg: Message }) {
    if (msg.type === "images") {
      let payload: { urls: string[]; names?: string[]; caption?: string } | null = null;
      try {
        const v = JSON.parse(msg.message);
        if (v && Array.isArray(v.urls)) payload = v;
      } catch {}
      if (!payload) return <span style={{ color: "#94a3b8", fontStyle: "italic" }}>(invalid image bundle)</span>;
      return (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {payload.urls.map((u, i) => {
              const fullUrl = getMediaUrl(u);
              const fName = payload!.names?.[i] || u.split("/").pop() || `image_${i + 1}.jpg`;
              const dl = getDownloadUrl(u, fName);
              return (
                <div key={i} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <a href={fullUrl} target="_blank" rel="noreferrer">
                    <img src={fullUrl} alt={fName} style={{ width: 140, height: 140, objectFit: "cover", borderRadius: 6, border: "1px solid #334155", cursor: "pointer" }} />
                  </a>
                  <a href={dl} download={fName} style={{ color: "#60a5fa", fontSize: 11, textDecoration: "none", textAlign: "center" }}>⬇</a>
                </div>
              );
            })}
          </div>
          {payload.caption && (
            <div style={{ marginTop: 8, color: "#e2e8f0", fontSize: 14, wordBreak: "break-word" }}>
              {renderTextWithLinks(payload.caption)}
            </div>
          )}
        </div>
      );
    }
    const url = getMediaUrl(msg.message);
    const fileName = msg.fileName || msg.message.split("/").pop() || "file";
    const dlUrl = getDownloadUrl(msg.message, fileName);
    if (msg.type === "image") {
      return (
        <div style={{ marginTop: 6 }}>
          <a href={url} target="_blank" rel="noreferrer">
            <img src={url} alt="attachment" style={{ maxWidth: 320, maxHeight: 240, borderRadius: 8, display: "block", border: "1px solid #334155", cursor: "pointer" }} />
          </a>
          <a href={dlUrl} download={fileName} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 6, color: "#60a5fa", fontSize: 12, textDecoration: "none" }}>
            ⬇ Download Image
          </a>
        </div>
      );
    }
    if (msg.type === "video") {
      return (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#0f172a", borderRadius: 8, padding: "8px 12px", border: "1px solid #334155", marginBottom: 6 }}>
            <span style={{ fontSize: 20 }}>🎥</span>
            <span style={{ color: "#e2e8f0", fontSize: 13, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fileName}</span>
          </div>
          <video controls style={{ maxWidth: 360, maxHeight: 240, borderRadius: 8, display: "block", border: "1px solid #334155", background: "#000", marginBottom: 6 }}>
            <source src={url} />
            Your browser does not support video playback.
          </video>
          <a href={dlUrl} download={fileName} style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#60a5fa", fontSize: 12, textDecoration: "none" }}>
            ⬇ Download Video
          </a>
        </div>
      );
    }
    if (msg.type === "pdf") {
      return (
        <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#0f172a", borderRadius: 8, padding: "8px 12px", border: "1px solid #334155" }}>
            <span style={{ fontSize: 20 }}>📄</span>
            <span style={{ color: "#e2e8f0", fontSize: 13, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fileName}</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={url} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#a78bfa", fontSize: 12, textDecoration: "none", background: "#1e293b", border: "1px solid #334155", borderRadius: 6, padding: "4px 10px" }}>
              👁 View PDF
            </a>
            <a href={dlUrl} download={fileName} style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#60a5fa", fontSize: 12, textDecoration: "none", background: "#1e293b", border: "1px solid #334155", borderRadius: 6, padding: "4px 10px" }}>
              ⬇ Download PDF
            </a>
          </div>
        </div>
      );
    }
    if (msg.type === "voice") {
      return (
        <div style={{ marginTop: 6 }}>
          <audio controls style={{ maxWidth: 280, display: "block" }}>
            <source src={url} />
            Your browser does not support audio playback.
          </audio>
          <a href={dlUrl} download={fileName} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 4, color: "#60a5fa", fontSize: 12, textDecoration: "none" }}>
            ⬇ Download Audio
          </a>
        </div>
      );
    }
    return <a href={url} target="_blank" rel="noreferrer" style={{ color: "#60a5fa" }}>📎 View File</a>;
  }

  const tabs: { key: Tab; label: string; icon: string }[] = [
    { key: "users", label: "Users", icon: "👥" },
    { key: "contacts", label: "Contacts", icon: "🔗" },
    { key: "conversations", label: "Conversations", icon: "💬" },
    { key: "messages", label: "Messages", icon: "📨" },
  ];

  const students = users.filter(u => u.role === "student");
  const tutors = users.filter(u => u.role === "tutor");

  return (
    <div style={{ minHeight: "100vh", background: "#0f172a", fontFamily: "'Inter', sans-serif", color: "#f1f5f9" }}>
      {/* Header */}
      <div style={{ background: "#1e293b", borderBottom: "1px solid #334155", padding: "14px 24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 24 }}>🛡️</span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>SEA Admin Panel</div>
            <div style={{ fontSize: 12, color: "#94a3b8" }}>Logged in as <b style={{ color: "#60a5fa" }}>{adminUser}</b></div>
          </div>
        </div>
        <button onClick={handleLogout} style={{ ...btnSecondary, padding: "8px 16px" }}>Logout</button>
      </div>

      {/* Stats bar */}
      <div style={{ display: "flex", gap: 16, padding: "16px 24px", flexWrap: "wrap" }}>
        {[
          { label: "Total Users", value: users.length, color: "#3b82f6" },
          { label: "Students", value: students.length, color: "#059669" },
          { label: "Tutors", value: tutors.length, color: "#0891b2" },
          { label: "Conversations", value: conversations.length, color: "#7c3aed" },
        ].map(stat => (
          <div key={stat.label} style={{ background: "#1e293b", border: "1px solid #334155", borderRadius: 12, padding: "14px 20px", minWidth: 120, borderLeft: `4px solid ${stat.color}` }}>
            <div style={{ fontSize: 24, fontWeight: 700, color: stat.color }}>{stat.value}</div>
            <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: 4, padding: "0 24px", borderBottom: "1px solid #1e293b" }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ padding: "10px 18px", border: "none", background: "none", color: tab === t.key ? "#60a5fa" : "#94a3b8", fontWeight: tab === t.key ? 700 : 500, fontSize: 14, cursor: "pointer", borderBottom: tab === t.key ? "2px solid #3b82f6" : "2px solid transparent" }}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      <div style={{ padding: 24 }}>
        {error && <div style={{ background: "#450a0a", border: "1px solid #dc2626", color: "#fca5a5", borderRadius: 8, padding: "10px 14px", fontSize: 13, marginBottom: 16 }}>{error} <button onClick={() => setError("")} style={{ background: "none", border: "none", color: "#fca5a5", cursor: "pointer", marginLeft: 8 }}>✕</button></div>}
        {loading && <div style={{ color: "#94a3b8", padding: 20, textAlign: "center" }}>Loading...</div>}

        {/* USERS TAB */}
        {tab === "users" && !loading && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>All Users ({users.length})</h2>
              <button style={btnPrimary} onClick={() => setShowAddUser(true)}>+ Add User</button>
            </div>
            <div style={{ background: "#1e293b", borderRadius: 12, border: "1px solid #334155", overflow: "hidden" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#0f172a" }}>
                    {["Display Name", "Username", "Role", "Joined", "Actions"].map(h => (
                      <th key={h} style={{ padding: "12px 16px", textAlign: "left", color: "#94a3b8", fontSize: 12, fontWeight: 600, textTransform: "uppercase" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {users.map((user, i) => (
                    <tr key={user.id} style={{ borderTop: i > 0 ? "1px solid #1e293b" : "none" }}>
                      <td style={{ padding: "12px 16px", fontWeight: 600 }}>{user.displayName}</td>
                      <td style={{ padding: "12px 16px", color: "#60a5fa", fontFamily: "monospace" }}>@{user.username}</td>
                      <td style={{ padding: "12px 16px" }}><RoleBadge role={user.role} /></td>
                      <td style={{ padding: "12px 16px", color: "#94a3b8", fontSize: 13 }}>{new Date(user.createdAt).toLocaleDateString()}</td>
                      <td style={{ padding: "12px 16px", display: "flex", gap: 8 }}>
                        <button style={btnSecondary} onClick={() => { setShowEditUser(user); setEditUser({ displayName: user.displayName, role: user.role, password: "" }); }}>Edit</button>
                        <button style={btnDanger} onClick={() => handleDeleteUser(user.id)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {users.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#475569" }}>No users found.</div>}
            </div>
          </div>
        )}

        {/* CONTACTS TAB */}
        {tab === "contacts" && !loading && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Contact Assignments</h2>
              <button style={btnPrimary} onClick={() => setShowAssignContact(true)}>+ Assign Contact</button>
            </div>
            <p style={{ color: "#94a3b8", fontSize: 13, marginBottom: 20, marginTop: 0 }}>
              Students and tutors only see the contacts assigned here. Assign a student to a tutor so they can chat.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
              <div style={{ background: "#1e293b", borderRadius: 12, border: "1px solid #334155", padding: 20 }}>
                <h3 style={{ margin: "0 0 12px", color: "#34d399", fontSize: 15 }}>👨‍🎓 Students ({students.length})</h3>
                {students.map(s => {
                  const assigned = contacts.filter(c => c.username === s.username);
                  return (
                    <div key={s.id} style={{ padding: "8px 0", borderBottom: "1px solid #334155" }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{s.displayName} <span style={{ color: "#94a3b8", fontSize: 12 }}>@{s.username}</span></div>
                      {assigned.length > 0 ? assigned.map(c => (
                        <div key={c.id} style={{ color: "#60a5fa", fontSize: 12, marginTop: 2 }}>→ @{c.contactUsername}</div>
                      )) : <div style={{ color: "#475569", fontSize: 12, marginTop: 2 }}>No contacts assigned</div>}
                    </div>
                  );
                })}
              </div>
              <div style={{ background: "#1e293b", borderRadius: 12, border: "1px solid #334155", padding: 20 }}>
                <h3 style={{ margin: "0 0 12px", color: "#38bdf8", fontSize: 15 }}>👨‍🏫 Tutors ({tutors.length})</h3>
                {tutors.map(t => {
                  const assigned = contacts.filter(c => c.username === t.username);
                  return (
                    <div key={t.id} style={{ padding: "8px 0", borderBottom: "1px solid #334155" }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{t.displayName} <span style={{ color: "#94a3b8", fontSize: 12 }}>@{t.username}</span></div>
                      {assigned.length > 0 ? assigned.map(c => (
                        <div key={c.id} style={{ color: "#60a5fa", fontSize: 12, marginTop: 2 }}>→ @{c.contactUsername}</div>
                      )) : <div style={{ color: "#475569", fontSize: 12, marginTop: 2 }}>No contacts assigned</div>}
                    </div>
                  );
                })}
              </div>
            </div>
            <h3 style={{ fontSize: 15, marginBottom: 12 }}>All Assignments</h3>
            <div style={{ background: "#1e293b", borderRadius: 12, border: "1px solid #334155", overflow: "hidden" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#0f172a" }}>
                    {["User", "Can Chat With", "Action"].map(h => (
                      <th key={h} style={{ padding: "12px 16px", textAlign: "left", color: "#94a3b8", fontSize: 12, fontWeight: 600 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c, i) => (
                    <tr key={c.id} style={{ borderTop: i > 0 ? "1px solid #334155" : "none" }}>
                      <td style={{ padding: "10px 16px", color: "#60a5fa" }}>@{c.username}</td>
                      <td style={{ padding: "10px 16px", color: "#34d399" }}>@{c.contactUsername}</td>
                      <td style={{ padding: "10px 16px" }}>
                        <button style={btnDanger} onClick={() => handleRemoveContact(c.id)}>Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {contacts.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#475569" }}>No contacts assigned yet.</div>}
            </div>
          </div>
        )}

        {/* CONVERSATIONS TAB */}
        {tab === "conversations" && !loading && (
          <div>
            <h2 style={{ margin: "0 0 16px", fontSize: 18, fontWeight: 700 }}>All Conversations ({conversations.length})</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {conversations.map((convo, i) => {
                const name1 = getDisplayName(convo.user1);
                const name2 = getDisplayName(convo.user2);
                const isMedia = convo.lastMessage.includes("/api/media/");
                const previewText = isMedia ? "📎 Media attachment" : convo.lastMessage;
                return (
                  <div key={i} style={{ background: "#1e293b", border: "1px solid #334155", borderRadius: 12, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>
                        <span style={{ color: "#60a5fa" }}>{name1}</span>
                        <span style={{ color: "#94a3b8", fontSize: 12, margin: "0 4px" }}>(@{getUsername(convo.user1)})</span>
                        <span style={{ color: "#94a3b8", margin: "0 6px" }}>↔</span>
                        <span style={{ color: "#34d399" }}>{name2}</span>
                        <span style={{ color: "#94a3b8", fontSize: 12, margin: "0 4px" }}>(@{getUsername(convo.user2)})</span>
                      </div>
                      <div style={{ color: "#94a3b8", fontSize: 13, marginTop: 4, maxWidth: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{previewText}</div>
                      <div style={{ color: "#475569", fontSize: 12, marginTop: 2 }}>{convo.count} messages · {new Date(convo.lastTime).toLocaleString()}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button style={btnPrimary} onClick={() => { setSelectedConvo(convo); setTab("messages"); }}>View Messages</button>
                      <button style={btnDanger} onClick={() => handleClearConversation(convo.user1, convo.user2)}>Clear</button>
                    </div>
                  </div>
                );
              })}
              {conversations.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#475569" }}>No conversations yet.</div>}
            </div>
          </div>
        )}

        {/* MESSAGES TAB */}
        {tab === "messages" && (
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
              <button style={btnSecondary} onClick={() => { setTab("conversations"); setSelectedConvo(null); }}>← Back</button>
              {selectedConvo && (
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                  <span style={{ color: "#60a5fa" }}>{getDisplayName(selectedConvo.user1)}</span>
                  <span style={{ color: "#94a3b8", fontSize: 13, fontWeight: 400, margin: "0 4px" }}>(@{getUsername(selectedConvo.user1)})</span>
                  <span style={{ color: "#94a3b8", margin: "0 8px" }}>↔</span>
                  <span style={{ color: "#34d399" }}>{getDisplayName(selectedConvo.user2)}</span>
                  <span style={{ color: "#94a3b8", fontSize: 13, fontWeight: 400, margin: "0 4px" }}>(@{getUsername(selectedConvo.user2)})</span>
                </h2>
              )}
              {!selectedConvo && <h2 style={{ margin: 0 }}>Select a conversation first</h2>}
            </div>
            {!loading && selectedConvo && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {messages.map(msg => (
                  <div key={msg.id} style={{ background: "#1e293b", border: "1px solid #334155", borderRadius: 10, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4, flexWrap: "wrap" }}>
                        <span style={{ color: "#60a5fa", fontWeight: 700, fontSize: 13 }}>{getDisplayName(msg.sender)}</span>
                        <span style={{ color: "#94a3b8", fontSize: 11 }}>(@{getUsername(msg.sender)})</span>
                        <span style={{ color: "#475569", fontSize: 11 }}>→</span>
                        <span style={{ color: "#34d399", fontWeight: 700, fontSize: 13 }}>{getDisplayName(msg.receiver)}</span>
                        <span style={{ color: "#94a3b8", fontSize: 11 }}>(@{getUsername(msg.receiver)})</span>
                        <span style={{ background: "#334155", borderRadius: 4, padding: "1px 6px", fontSize: 11, color: "#94a3b8" }}>{msg.type}</span>
                        {msg.editedAt && (
                          <span title={`edited ${new Date(msg.editedAt).toLocaleString()}`} style={{ background: "#78350f", borderRadius: 4, padding: "1px 6px", fontSize: 11, color: "#fef3c7" }}>edited</span>
                        )}
                        {msg.deletedAt && (
                          <span title={`deleted ${new Date(msg.deletedAt).toLocaleString()}`} style={{ background: "#7f1d1d", borderRadius: 4, padding: "1px 6px", fontSize: 11, color: "#fee2e2" }}>deleted</span>
                        )}
                        <span style={{ color: "#475569", fontSize: 11 }}>{new Date(msg.timestamp).toLocaleString()}</span>
                      </div>
                      <div style={{ color: "#e2e8f0", fontSize: 14, wordBreak: "break-word", opacity: msg.deletedAt ? 0.55 : 1, fontStyle: msg.deletedAt ? "italic" : "normal" }}>
                        {msg.type === "text" ? renderTextWithLinks(msg.message) : <AdminMediaPreview msg={msg} />}
                      </div>
                    </div>
                    <button style={{ ...btnDanger, marginLeft: 12, flexShrink: 0 }} onClick={() => handleDeleteMessage(msg.id)}>Delete</button>
                  </div>
                ))}
                {messages.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#475569" }}>No messages in this conversation.</div>}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {showAddUser && (
        <Modal title="Add New User" onClose={() => setShowAddUser(false)}>
          <form onSubmit={handleCreateUser}>
            <div style={{ marginBottom: 12 }}><label style={labelStyle}>Display Name</label><input style={inputStyle} value={newUser.displayName} onChange={e => setNewUser(p => ({ ...p, displayName: e.target.value }))} required /></div>
            <div style={{ marginBottom: 12 }}><label style={labelStyle}>Username</label><input style={inputStyle} value={newUser.username} onChange={e => setNewUser(p => ({ ...p, username: e.target.value }))} required /></div>
            <div style={{ marginBottom: 12 }}><label style={labelStyle}>Password</label><input style={inputStyle} type="password" value={newUser.password} onChange={e => setNewUser(p => ({ ...p, password: e.target.value }))} required /></div>
            <div style={{ marginBottom: 20 }}>
              <label style={labelStyle}>Role</label>
              <select style={inputStyle} value={newUser.role} onChange={e => setNewUser(p => ({ ...p, role: e.target.value }))}>
                <option value="student">Student</option>
                <option value="tutor">Tutor</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" style={btnSecondary} onClick={() => setShowAddUser(false)}>Cancel</button>
              <button type="submit" style={btnPrimary}>Create User</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit User Modal */}
      {showEditUser && (
        <Modal title={`Edit: ${showEditUser.displayName}`} onClose={() => setShowEditUser(null)}>
          <form onSubmit={handleUpdateUser}>
            <div style={{ marginBottom: 12 }}><label style={labelStyle}>Display Name</label><input style={inputStyle} value={editUser.displayName} onChange={e => setEditUser(p => ({ ...p, displayName: e.target.value }))} /></div>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Role</label>
              <select style={inputStyle} value={editUser.role} onChange={e => setEditUser(p => ({ ...p, role: e.target.value }))}>
                <option value="student">Student</option>
                <option value="tutor">Tutor</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div style={{ marginBottom: 20 }}><label style={labelStyle}>New Password (leave blank to keep)</label><input style={inputStyle} type="password" value={editUser.password} onChange={e => setEditUser(p => ({ ...p, password: e.target.value }))} /></div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" style={btnSecondary} onClick={() => setShowEditUser(null)}>Cancel</button>
              <button type="submit" style={btnPrimary}>Save Changes</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Assign Contact Modal */}
      {showAssignContact && (
        <Modal title="Assign Contact" onClose={() => setShowAssignContact(false)}>
          <p style={{ color: "#94a3b8", fontSize: 13, marginTop: 0 }}>Assign a student to a tutor so they can see each other and chat.</p>
          <form onSubmit={handleAssignContact}>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Student Username</label>
              <select style={inputStyle} value={assignForm.username} onChange={e => setAssignForm(p => ({ ...p, username: e.target.value }))} required>
                <option value="">Select student...</option>
                {students.map(s => <option key={s.id} value={s.username}>{s.displayName} (@{s.username})</option>)}
              </select>
            </div>
            <div style={{ marginBottom: 20 }}>
              <label style={labelStyle}>Tutor Username</label>
              <select style={inputStyle} value={assignForm.contactUsername} onChange={e => setAssignForm(p => ({ ...p, contactUsername: e.target.value }))} required>
                <option value="">Select tutor...</option>
                {tutors.map(t => <option key={t.id} value={t.username}>{t.displayName} (@{t.username})</option>)}
              </select>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" style={btnSecondary} onClick={() => setShowAssignContact(false)}>Cancel</button>
              <button type="submit" style={btnPrimary}>Assign</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
