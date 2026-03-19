import { useEffect } from "react";

interface SplashScreenProps {
  onDone: () => void;
}

export default function SplashScreen({ onDone }: SplashScreenProps) {
  useEffect(() => {
    const timer = setTimeout(onDone, 2500);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white">
      <div className="flex flex-col items-center gap-6 animate-fade-in">
        <div
          className="w-32 h-32 rounded-2xl flex items-center justify-center shadow-xl"
          style={{ background: "linear-gradient(135deg, #1A237E 0%, #3949AB 50%, #5C6BC0 100%)" }}
        >
          <span className="text-white font-bold text-4xl tracking-tight">SEA</span>
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-bold text-[#1A237E]">SEA Chat Support</h1>
          <p className="text-sm text-slate-500 italic mt-1">Secrets Of Success, Wide Open</p>
        </div>
        <div className="w-48 h-1 bg-gray-100 rounded-full overflow-hidden mt-2">
          <div
            className="h-full rounded-full"
            style={{
              background: "linear-gradient(90deg, #1A237E, #5C6BC0)",
              animation: "loading-bar 2.5s linear forwards",
            }}
          />
        </div>
      </div>
      <style>{`
        @keyframes loading-bar {
          from { width: 0%; }
          to { width: 100%; }
        }
        @keyframes fade-in {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-in { animation: fade-in 0.6s ease-out; }
      `}</style>
    </div>
  );
}
