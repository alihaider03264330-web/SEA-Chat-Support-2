import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import SplashScreen from "@/pages/SplashScreen";
import LoginScreen from "@/pages/LoginScreen";
import HomeScreen from "@/pages/HomeScreen";
import AdminLogin from "@/pages/AdminLogin";
import AdminDashboard from "@/pages/AdminDashboard";
import { getStoredUser, type AuthUser } from "@/lib/auth";
import { getAdminUser } from "@/lib/adminApi";

const queryClient = new QueryClient();

const isAdminPath = window.location.pathname.includes("/admin");

type AppState = "splash" | "login" | "home";

function AdminApp() {
  const stored = getAdminUser();
  const [adminUser, setAdminUser] = useState<string | null>(stored);

  if (!adminUser) {
    return <AdminLogin onLogin={setAdminUser} />;
  }
  return <AdminDashboard adminUser={adminUser} onLogout={() => setAdminUser(null)} />;
}

function ChatApp() {
  const storedUser = getStoredUser();
  const [state, setState] = useState<AppState>(storedUser ? "home" : "splash");
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(storedUser);

  if (state === "splash") {
    return <SplashScreen onDone={() => setState("login")} />;
  }

  if (state === "login" || !currentUser) {
    return (
      <LoginScreen
        onLogin={(user) => {
          setCurrentUser(user);
          setState("home");
        }}
      />
    );
  }

  return (
    <HomeScreen
      currentUser={currentUser}
      onLogout={() => {
        setCurrentUser(null);
        setState("login");
      }}
    />
  );
}

function AppContent() {
  if (isAdminPath) {
    return <AdminApp />;
  }
  return <ChatApp />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppContent />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
