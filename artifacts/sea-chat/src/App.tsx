import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import SplashScreen from "@/pages/SplashScreen";
import LoginScreen from "@/pages/LoginScreen";
import HomeScreen from "@/pages/HomeScreen";
import { getStoredUser, type AuthUser } from "@/lib/auth";

const queryClient = new QueryClient();

type AppState = "splash" | "login" | "home";

function AppContent() {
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
