import { useState, useEffect, useRef, useCallback } from "react";
import { apiGet, apiPost, apiUpload } from "@/lib/api";
import { getSocket, disconnectSocket } from "@/lib/socket";
import { type AuthUser } from "@/lib/auth";
import { ArrowLeft, Send, Image, FileText, Mic, MicOff, Play, Pause, Download } from "lucide-react";

interface Message {
  id: number;
  sender: string;
  receiver: string;
  message: string;
  type: "text" | "image" | "pdf" | "voice";
  fileName: string | null;
  timestamp: string;
}

interface User {
  id: number;
  username: string;
  displayName: string;
}

interface ChatScreenProps {
  currentUser: AuthUser;
  targetUser: User;
  onBack: () => void;
}

export default function ChatScreen({ currentUser, targetUser, onBack }: ChatScreenProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [connected, setConnected] = useState(false);
  const [playingVoice, setPlayingVoice] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

  const fetchMessages = useCallback(async () => {
    try {
      const data = await apiGet<Message[]>(
        `/messages?sender=${currentUser.username}&receiver=${targetUser.username}`
      );
      setMessages(data);
    } catch (err) {
      console.error(err);
    }
  }, [currentUser.username, targetUser.username]);

  useEffect(() => {
    fetchMessages();

    const socket = getSocket();

    const handleConnect = () => {
      setConnected(true);
      socket.emit("join", currentUser.username);
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const handleNewMessage = (msg: Message) => {
      const isRelevant =
        (msg.sender === currentUser.username && msg.receiver === targetUser.username) ||
        (msg.sender === targetUser.username && msg.receiver === currentUser.username);
      if (isRelevant) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      }
    };

    const handleMessageDeleted = ({ id: deletedId }: { id: number }) => {
      setMessages((prev) => prev.filter((m) => m.id !== deletedId));
    };

    const handleConversationCleared = ({ user1, user2 }: { user1: string; user2: string }) => {
      const cu = currentUser.username;
      const tu = targetUser.username;
      const cid = String(currentUser.id);
      const tid = String(targetUser.id);
      const involvesMe = user1 === cu || user1 === cid || user2 === cu || user2 === cid;
      const involvesTarget = user1 === tu || user1 === tid || user2 === tu || user2 === tid;
      if (involvesMe && involvesTarget) setMessages([]);
    };

    if (socket.connected) {
      handleConnect();
    }

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("new_message", handleNewMessage);
    socket.on("message_deleted", handleMessageDeleted);
    socket.on("conversation_cleared", handleConversationCleared);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("new_message", handleNewMessage);
      socket.off("message_deleted", handleMessageDeleted);
      socket.off("conversation_cleared", handleConversationCleared);
    };
  }, [fetchMessages, currentUser.username, targetUser.username]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const sendMessage = async (content: string, type: Message["type"]) => {
    if (!content.trim() && type === "text") return;
    setSending(true);
    try {
      await apiPost<Message>("/messages", {
        sender: currentUser.username,
        receiver: targetUser.username,
        message: content,
        type,
      });
      if (type === "text") setText("");
    } catch (err) {
      console.error(err);
    } finally {
      setSending(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    try {
      const { url } = await apiUpload(file, "image");
      await sendMessage(url, "image");
    } catch (err) {
      console.error(err);
    } finally {
      setSending(false);
    }
    e.target.value = "";
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    try {
      const { url } = await apiUpload(file, "pdf");
      await sendMessage(url, "pdf");
    } catch (err) {
      console.error(err);
    } finally {
      setSending(false);
    }
    e.target.value = "";
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const file = new File([blob], `voice_${Date.now()}.webm`, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        setSending(true);
        try {
          const { url } = await apiUpload(file, "voice");
          await sendMessage(url, "voice");
        } catch (err) {
          console.error(err);
        } finally {
          setSending(false);
        }
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      alert("Microphone permission denied");
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
  };

  const toggleVoice = (msgId: number, url: string) => {
    if (playingVoice === msgId) {
      audioRef.current?.pause();
      setPlayingVoice(null);
    } else {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      const audio = new Audio(`${BASE}${url}`);
      audio.onended = () => setPlayingVoice(null);
      audio.play().catch(console.error);
      audioRef.current = audio;
      setPlayingVoice(msgId);
    }
  };

  const formatTime = (ts: string) => {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  return (
    <div className="flex flex-col h-screen bg-[#eef0f8]">
      <header
        className="flex items-center gap-3 px-4 py-3 shadow-md flex-shrink-0"
        style={{ background: "linear-gradient(135deg, #1A237E 0%, #283593 100%)" }}
      >
        <button onClick={onBack} className="text-white hover:bg-white/10 p-1 rounded-lg transition">
          <ArrowLeft size={20} />
        </button>
        <div
          className="w-9 h-9 rounded-full flex items-center justify-center text-white font-bold flex-shrink-0"
          style={{ background: `hsl(${(targetUser.id * 47) % 360}, 55%, 55%)` }}
        >
          {targetUser.displayName.charAt(0).toUpperCase()}
        </div>
        <div className="flex-1">
          <p className="text-white font-semibold leading-none">{targetUser.displayName}</p>
          <p className="text-blue-200 text-xs">@{targetUser.username}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <div className={`w-2 h-2 rounded-full ${connected ? "bg-green-400" : "bg-gray-400"}`} />
          <span className="text-blue-200 text-xs">{connected ? "Live" : "Connecting..."}</span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full text-gray-400">
            <p className="text-sm text-center">Start chatting with {targetUser.displayName}!</p>
          </div>
        )}
        {messages.map((msg) => {
          const isMe = msg.sender === currentUser.username;
          return (
            <div key={msg.id} className={`flex ${isMe ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[75%] rounded-2xl px-4 py-2.5 shadow-xs ${
                  isMe ? "rounded-br-sm text-white" : "rounded-bl-sm bg-white text-gray-800"
                }`}
                style={isMe ? { background: "linear-gradient(135deg, #1A237E, #3949AB)" } : {}}
              >
                {msg.type === "text" && (
                  <p className="text-sm leading-relaxed break-words">{msg.message}</p>
                )}
                {msg.type === "image" && (
                  <img
                    src={`${BASE}${msg.message}`}
                    alt="Image"
                    className="max-w-full rounded-lg max-h-48 object-cover"
                  />
                )}
                {msg.type === "pdf" && (
                  <a
                    href={`${BASE}${msg.message}?download=1&name=${encodeURIComponent(msg.fileName || "document.pdf")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`flex items-center gap-2 text-sm underline ${isMe ? "text-blue-200" : "text-blue-600"}`}
                  >
                    <FileText size={16} />
                    <span>{msg.fileName || "PDF Document"}</span>
                    <Download size={14} />
                  </a>
                )}
                {msg.type === "voice" && (
                  <button
                    onClick={() => toggleVoice(msg.id, msg.message)}
                    className={`flex items-center gap-2 text-sm ${isMe ? "text-blue-200 hover:text-white" : "text-blue-600 hover:text-blue-800"} transition`}
                  >
                    {playingVoice === msg.id ? <Pause size={16} /> : <Play size={16} />}
                    <span>{playingVoice === msg.id ? "Playing..." : "Voice Note"}</span>
                    <Mic size={14} />
                  </button>
                )}
                <p className={`text-[10px] mt-1 ${isMe ? "text-blue-200" : "text-gray-400"} text-right`}>
                  {formatTime(msg.timestamp)}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      <div className="flex-shrink-0 bg-white border-t border-gray-200 px-3 py-3">
        <div className="flex items-end gap-2">
          <div className="flex gap-1">
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
            <input ref={pdfInputRef} type="file" accept=".pdf" className="hidden" onChange={handlePdfUpload} />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              className="p-2 rounded-xl text-blue-500 hover:bg-blue-50 transition disabled:opacity-40"
              title="Send image"
            >
              <Image size={20} />
            </button>
            <button
              onClick={() => pdfInputRef.current?.click()}
              disabled={sending}
              className="p-2 rounded-xl text-red-500 hover:bg-red-50 transition disabled:opacity-40"
              title="Send PDF"
            >
              <FileText size={20} />
            </button>
          </div>

          <div className="flex-1 bg-gray-100 rounded-2xl px-4 py-2.5 min-h-[42px] flex items-center">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(text, "text");
                }
              }}
              placeholder="Type a message..."
              className="w-full bg-transparent text-sm focus:outline-none"
            />
          </div>

          {text.trim() ? (
            <button
              onClick={() => sendMessage(text, "text")}
              disabled={sending}
              className="p-2.5 rounded-xl text-white transition disabled:opacity-40"
              style={{ background: "linear-gradient(135deg, #1A237E, #3949AB)" }}
            >
              <Send size={18} />
            </button>
          ) : (
            <button
              onMouseDown={startRecording}
              onMouseUp={stopRecording}
              onTouchStart={startRecording}
              onTouchEnd={stopRecording}
              disabled={sending}
              className={`p-2.5 rounded-xl transition disabled:opacity-40 ${
                isRecording ? "bg-red-500 text-white animate-pulse" : "text-white"
              }`}
              style={!isRecording ? { background: "linear-gradient(135deg, #1A237E, #3949AB)" } : {}}
              title="Hold to record voice"
            >
              {isRecording ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          )}
        </div>
        {isRecording && (
          <p className="text-xs text-center text-red-500 mt-1 animate-pulse">Recording... release to send</p>
        )}
      </div>
    </div>
  );
}
