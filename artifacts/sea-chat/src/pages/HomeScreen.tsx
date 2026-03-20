import { useState, useEffect } from "react";
import { apiGet } from "@/lib/api";
import { clearAuth, type AuthUser } from "@/lib/auth";
import ChatScreen from "./ChatScreen";
import { MessageSquare, LogOut, Search, Users } from "lucide-react";

interface User {
  id: number;
  username: string;
  displayName: string;
  createdAt: string;
}

interface HomeScreenProps {
  currentUser: AuthUser;
  onLogout: () => void;
}

export default function HomeScreen({ currentUser, onLogout }: HomeScreenProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiGet<User[]>(`/users?forUser=${encodeURIComponent(currentUser.username)}`)
      .then((data) => setUsers(data.filter((u) => u.username !== currentUser.username)))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [currentUser.username]);

  const handleLogout = () => {
    clearAuth();
    onLogout();
  };

  if (selectedUser) {
    return (
      <ChatScreen
        currentUser={currentUser}
        targetUser={selectedUser}
        onBack={() => setSelectedUser(null)}
      />
    );
  }

  const filtered = users.filter(
    (u) =>
      u.displayName.toLowerCase().includes(search.toLowerCase()) ||
      u.username.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen flex flex-col" style={{ background: "#f4f6fb" }}>
      <header
        className="px-4 py-4 flex items-center justify-between shadow-md"
        style={{ background: "linear-gradient(135deg, #1A237E 0%, #283593 100%)" }}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center">
            <span className="text-white font-bold text-sm">SEA</span>
          </div>
          <div>
            <h1 className="text-white font-bold text-lg leading-none">SEA Chat</h1>
            <p className="text-blue-200 text-xs">{currentUser.displayName}</p>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="flex items-center gap-1 text-white/80 hover:text-white text-sm transition"
        >
          <LogOut size={16} />
          Logout
        </button>
      </header>

      <div className="px-4 py-3">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts..."
            className="w-full pl-9 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] focus:border-transparent transition shadow-xs"
          />
        </div>
      </div>

      <div className="px-4 flex-1">
        <div className="flex items-center gap-2 mb-2 text-xs font-semibold text-gray-500 uppercase tracking-wide">
          <Users size={12} />
          Contacts ({filtered.length})
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-400">
            <div className="text-center">
              <div className="w-10 h-10 border-2 border-[#1A237E] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              Loading contacts...
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-gray-400">
            <MessageSquare size={40} className="mb-3 opacity-30" />
            <p className="text-sm">
              {search ? "No contacts found" : "No other users yet. Share the app!"}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((user) => (
              <button
                key={user.id}
                onClick={() => setSelectedUser(user)}
                className="w-full flex items-center gap-3 p-4 bg-white rounded-xl shadow-xs hover:shadow-sm border border-gray-100 hover:border-blue-200 transition-all text-left"
              >
                <div
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white font-bold text-lg flex-shrink-0"
                  style={{ background: `hsl(${(user.id * 47) % 360}, 55%, 45%)` }}
                >
                  {user.displayName.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-gray-900 truncate">{user.displayName}</p>
                  <p className="text-xs text-gray-400 truncate">@{user.username}</p>
                </div>
                <MessageSquare size={16} className="text-[#1A237E] opacity-50 flex-shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
