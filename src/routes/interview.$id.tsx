import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { requestVoiceToken, buildInterviewPrompt } from "@/lib/live-interview";
import { formatLiveStartupError, logLiveDiagnostic, type LiveStartupStage } from "@/lib/live-interview-diagnostics";
import { useServerFn } from "@tanstack/react-start";
import { jobs } from "@/lib/data";
import { applyAward, useProgress } from "@/lib/progress";
import { interviewTurn, interviewFeedback } from "@/lib/ai.functions";
import { getValidSession } from "@/lib/supabase";
import { UpgradeCta } from "@/components/UpgradeCta";
import { jobPayload } from "@/lib/job-payload";
import { ScoreBar } from "./applications.$id";
import { clearTranscript, loadTranscript, saveTranscript, truncateHistory } from "@/lib/transcript-store";

export const Route = createFileRoute("/interview/$id")({
  head: () => ({
    meta: [
      { title: "AI interview — Badgester" },
      { name: "description", content: "Practice a realistic interview with an AI hiring manager." },
      { property: "og:title", content: "AI interview — Badgester" },
      { property: "og:description", content: "Practice a realistic interview with an AI hiring manager." },
      { name: "robots", content: "noindex" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InterviewWithVoiceProvider,
});

type Msg = { role: "interviewer" | "candidate"; text: string };

function InterviewWithVoiceProvider() {
  return (
    <ConversationProvider>
      <Interview />
    </ConversationProvider>
  );
}

function normalizeLiveMessage(event: unknown): Msg | null {
  if (!event || typeof event !== "object") return null;
  const item = event as {
    message?: unknown;
    source?: unknown;
    role?: unknown;
    type?: unknown;
    isFinal?: unknown;
    is_final?: unknown;
  };
  if (item.isFinal === false || item.is_final === false) return null;
  if (typeof item.message !== "string" || !item.message.trim()) return null;
  const candidate = item.source === "user" || item.role === "candidate" || item.type === "user_transcript";
  return { role: candidate ? "candidate" : "interviewer", text: item.message.trim() };
}

type RecognitionResultLike = { 0: { transcript: string }; isFinal: boolean };
type RecognitionEventLike = { results: ArrayLike<RecognitionResultLike> };
type RecognitionErrorLike = { error: string };
type RecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => RecognitionLike;
  webkitSpeechRecognition?: new () => RecognitionLike;
};

function Interview() {
  const { id } = Route.useParams();
  const { state, update, ready } = useProgress();
  const app = state.applications.find((a) => a.id === id);
  const job = app && (app.jobSnapshot ?? jobs.find((j) => j.id === app.jobId));
  const [history, setHistory] = useState<Msg[]>([]);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceOutput, setVoiceOutput] = useState(false); // no auto-speak on mount
  const [speechOutputSupported, setSpeechOutputSupported] = useState(false);
  const [interviewMode, setInterviewMode] = useState<"manual" | "live">("manual");
  const [liveError, setLiveError] = useState("");
  const [liveStarting, setLiveStarting] = useState(false);
  const [liveText, setLiveText] = useState("");
  const liveStageRef = useRef<LiveStartupStage>("idle");
  const liveMessageKeys = useRef(new Set<string>());
  const turn = useServerFn(interviewTurn);
  const feedback = useServerFn(interviewFeedback);
  const liveConversation = useConversation({
    onMessage: (event: unknown) => {
      const message = normalizeLiveMessage(event);
      if (!message) return;
      const key = message.role + ":" + message.text;
      if (liveMessageKeys.current.has(key)) return;
      liveMessageKeys.current.add(key);
      setHistory((previous) => {
        const last = previous[previous.length - 1];
        if (last?.role === message.role && last.text === message.text) return previous;
        return [...previous, message];
      });
    },
    onError: (error: unknown) => {
      logLiveDiagnostic("sdk-error", { stage: liveStageRef.current, error });
      setLiveError(formatLiveStartupError(error, liveStageRef.current));
      setLiveStarting(false);
    },
    onConnect: () => {
      logLiveDiagnostic("connected", { stage: liveStageRef.current, connectionType: "webrtc" });
      liveStageRef.current = "idle";
      setLiveStarting(false);
    },
    onDisconnect: () => {
      logLiveDiagnostic("disconnected", { stage: liveStageRef.current });
      setLiveStarting(false);
    },
    onStatusChange: (event) => {
      logLiveDiagnostic("status-change", event);
    },
    onDebug: (event) => {
      logLiveDiagnostic("sdk-debug", event);
    },
    ...(job ? { overrides: {
      agent: {
        prompt: {
          prompt: buildInterviewPrompt(job),
        },
        language: "en" as const,
      },
    }} : {}),
  });
  const liveEndRef = useRef(liveConversation.endSession);
  liveEndRef.current = liveConversation.endSession;
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const turnRevision = useRef(0);

  function selectMode(mode: "manual" | "live") {
    if (mode === interviewMode) return;
    turnRevision.current += 1;
    void liveConversation.endSession();
    recognitionRef.current?.abort();
    window.speechSynthesis?.cancel();
    setListening(false);
    setBusy(false);
    setInterviewMode(mode);
    setDone(history.filter((m) => m.role === "interviewer").length >= 5);
    setErr("");
    setLiveError("");
    setLiveStarting(false);
    if (mode === "manual" && history.length === 0) void next([]);
  }

  async function next(h: Msg[]) {
    if (!job || !app) return;
    const revision = ++turnRevision.current;
    setBusy(true); setErr("");
    try {
      const r = await turn({ data: { job: jobPayload(job), resume: app.resume, history: h, accessToken: (await getValidSession())?.access_token } });
      if (revision !== turnRevision.current) return;
      setHistory([...h, { role: "interviewer", text: r.question }]);
      if (r.done) setDone(true);
    } catch (e) { if (revision === turnRevision.current) setErr(e instanceof Error ? e.message : "Error"); }
    finally { if (revision === turnRevision.current) setBusy(false); }
  }

  const isPro = state.plan === "pro";
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    const saved = loadTranscript(id);
    if (saved.length && !app?.interview) {
      setHistory(saved);
      started.current = true;
      if (saved.filter((m) => m.role === "interviewer").length >= 5) setDone(true);
    }
  }, [ready, id, app?.interview]);
  useEffect(() => {
    if (history.length) saveTranscript(id, history);
  }, [history, id]);
  useEffect(() => {
    if (ready && isPro && app && !app.interview && !started.current) { started.current = true; next([]); }
  }, [ready, app, isPro]); // eslint-disable-line
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [history, busy]);

  useEffect(() => {
    setSpeechOutputSupported(typeof window !== "undefined" && "speechSynthesis" in window);
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      recognitionRef.current?.abort();
      void liveEndRef.current();
    };
  }, []);

  useEffect(() => {
    if (interviewMode !== "manual" || !voiceOutput || !speechOutputSupported || !history.length || typeof window === "undefined") return;
    const latest = history[history.length - 1];
    if (!latest || latest.role !== "interviewer") return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(latest.text);
    utterance.lang = "en-US";
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
    return () => window.speechSynthesis.cancel();
  }, [history, voiceOutput, speechOutputSupported, interviewMode]);

  function startListening() {
    if (typeof window === "undefined") return;
    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError("Speech recognition is not supported in this browser. Try the latest Chrome or Microsoft Edge, or type your answer below.");
      return;
    }
    setVoiceError("");
    setErr("");
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      const words: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const transcript = event.results[i]?.[0]?.transcript;
        if (transcript) words.push(transcript);
      }
      setAnswer(words.join(" ").trim());
    };
    recognition.onerror = (event) => {
      const message = event.error === "not-allowed"
        ? "Microphone permission was denied. Allow microphone access in your browser settings, then try again."
        : event.error === "no-speech"
          ? "No speech was detected. Try again and speak clearly."
          : `Voice recognition stopped (${event.error}). You can retry or type your answer.`;
      setVoiceError(message);
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError("The microphone could not start. Please try again or type your answer.");
      setListening(false);
    }
  }

  function stopListening() {
    recognitionRef.current?.stop();
    setListening(false);
  }

  function submitAnswer() {
    if (!answer.trim() || busy) return;
    if (listening) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
    }
    const h: Msg[] = [...history, { role: "candidate", text: answer.trim() }];
    setHistory(h);
    setAnswer("");
    setVoiceError("");
    next(h);
  }

  async function startLiveInterview() {
    if (liveStarting || liveConversation.status !== "disconnected") return;
    setLiveError("");
    setErr("");
    setVoiceError("");
    setLiveStarting(true);
    liveStageRef.current = "microphone";
    try {
      if (
        typeof window === "undefined" ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof RTCPeerConnection === "undefined"
      ) {
        throw new Error("This browser does not support live voice. Try the latest Chrome or Edge, or use manual interview mode.");
      }

      // Request microphone permission before fetching a short-lived session token.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());

      liveStageRef.current = "token";
      const { token, userId } = await requestVoiceToken();

      recognitionRef.current?.abort();
      recognitionRef.current = null;
      setListening(false);
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      liveMessageKeys.current.clear();
      setDone(false);
      setInterviewMode("live");

      // These are WebRTC conversation tokens, so explicitly choose WebRTC and
      // await startup so SDK rejections are handled by this catch block.
      liveStageRef.current = "connection";
      logLiveDiagnostic("starting-webrtc", { stage: liveStageRef.current, connectionType: "webrtc" });
      await liveConversation.startSession({
        conversationToken: token,
        connectionType: "webrtc",
        userId,
        ...(job ? { overrides: { agent: { prompt: { prompt: buildInterviewPrompt(job) }, language: "en" as const } } } : {}),
      });
    } catch (error) {
      logLiveDiagnostic("startup-failed", { stage: liveStageRef.current, error });
      setLiveStarting(false);
      setLiveError(formatLiveStartupError(error, liveStageRef.current));
      liveStageRef.current = "idle";
    }
  }

  async function endLiveInterview() {
    try {
      await liveConversation.endSession();
    } catch {
      // The transcript is still available for feedback if the connection already dropped.
    }
    setDone(true);
    setLiveStarting(false);
  }

  function sendLiveText() {
    const text = liveText.trim();
    if (!text || liveConversation.status !== "connected") return;
    const key = "candidate:" + text;
    if (!liveMessageKeys.current.has(key)) {
      liveMessageKeys.current.add(key);
      setHistory((previous) => [...previous, { role: "candidate", text }]);
    }
    liveConversation.sendUserMessage(text);
    setLiveText("");
  }

  async function finish() {
    if (!job || !app) return;
    setBusy(true); setErr("");
    try {
      const r = await feedback({ data: { job: jobPayload(job), history: truncateHistory(history), accessToken: (await getValidSession())?.access_token } });
      update((s) =>
        applyAward(
          { ...s, applications: s.applications.map((a) => (a.id === id ? { ...a, interview: r } : a)) },
          "interview_complete",
          { dedupeKey: `interview:${id}:${r.overall}`, label: `Interview complete — ${r.overall}/100` },
        ),
      );
      clearTranscript(id);
    } catch (e) { setErr(e instanceof Error ? e.message : "Error"); }
    finally { setBusy(false); }
  }

  if (!ready) return <div className="p-10 text-center text-muted-foreground">Loading…</div>;
  if (!app || !job) return <div className="p-10 text-center">Interview not found. <Link to="/dashboard" className="text-primary">Dashboard</Link></div>;

  if (app.interview) {
    const r = app.interview;
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-sm text-muted-foreground">Interview feedback</p>
        <h1 className="text-3xl font-bold">{job.title} · {job.employer}</h1>
        <div className="mt-6 rounded-lg border border-border bg-hero p-6 text-foreground">
          <p className="font-display text-5xl font-bold">{r.overall}<span className="text-xl">/100</span></p>
          <p className="mt-2 text-foreground/85">{r.summary}</p>
        </div>
        <div className="mt-6 space-y-3">
          {r.scores.map((s) => (
            <div key={s.name} className="rounded-lg border bg-card p-4">
              <div className="flex justify-between text-sm font-semibold"><span>{s.name}</span><span>{s.score}</span></div>
              <div className="mt-2"><ScoreBar score={s.score} /></div>
              <p className="mt-2 text-sm text-muted-foreground">{s.evidence}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 rounded-lg border bg-card p-5">
          <h2 className="font-semibold">Your practice plan</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{r.improvements.map((i) => <li key={i}>{i}</li>)}</ol>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={() => { clearTranscript(id); update((s) => ({ ...s, applications: s.applications.map((a) => { if (a.id !== id) return a; const { interview: _drop, ...rest } = a; return rest; }) })); window.location.reload(); }} className="inline-flex h-11 items-center rounded-lg bg-primary px-5 font-semibold text-primary-foreground">Retake interview</button>
          <Link to="/jobs" className="inline-flex h-11 items-center font-semibold text-primary">Apply to another role →</Link>
        </div>
      </div>
    );
  }

  if (!isPro) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-bold">Interview: {job.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{job.employer} · practice simulation</p>
        <div className="mt-6">
          <UpgradeCta feature="Mock interviews" />
        </div>
        <Link to="/dashboard" className="mt-6 inline-block font-semibold text-primary">Back to dashboard →</Link>
      </div>
    );
  }

  const latestQuestion = [...history].reverse().find((message) => message.role === "interviewer");

  return (
    <div className="mx-auto flex max-w-3xl flex-col px-4 py-8">
      <h1 className="text-2xl font-bold">Interview: {job.title}</h1>
      <p className="text-sm text-muted-foreground">Hiring manager, {job.employer} · about 5 questions · practice simulation</p>

      <div className="mt-4 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold">Choose your interview experience</h2><p className="mt-1 text-xs text-muted-foreground">Live mode uses ElevenLabs for a natural spoken conversation. Manual mode keeps the existing practice flow.</p></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => selectMode("live")} className={"h-9 rounded-md px-3 text-sm font-semibold " + (interviewMode === "live" ? "bg-primary text-primary-foreground" : "border")}>Live voice</button>
            <button type="button" onClick={() => selectMode("manual")} className={"h-9 rounded-md px-3 text-sm font-semibold " + (interviewMode === "manual" ? "bg-primary text-primary-foreground" : "border")}>Manual practice</button>
          </div>
        </div>
        {interviewMode === "live" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm" role="status">Status: {liveStarting || liveConversation.status === "connecting" ? "Connecting…" : liveConversation.status === "connected" ? liveConversation.isSpeaking ? "Recruiter speaking" : liveConversation.isMuted ? "Muted" : "Listening" : done ? "Finished" : "Ready"}</p>
            <p className="text-xs text-muted-foreground">This is an AI practice interview, not a real employer screening. Your speech is processed by ElevenLabs. Workforce Prep does not record raw audio in this feature.</p>
            {liveError && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{liveError}</p>}
            {err && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
            <div className="max-h-80 space-y-3 overflow-y-auto rounded-md border p-3">
              {history.length ? history.map((message, index) => <div key={message.role + "-" + index} className={message.role === "candidate" ? "ml-auto max-w-[90%] rounded-md border border-border bg-ink px-3 py-2 text-ink-foreground" : "max-w-[90%] rounded-md bg-muted px-3 py-2"}><p className="mb-1 text-xs font-semibold">{message.role === "candidate" ? "You" : "AI recruiter"}</p><p className="whitespace-pre-wrap text-sm">{message.text}</p></div>) : <p className="text-sm text-muted-foreground">Start the live interview to begin your conversation.</p>}
            </div>
            {liveConversation.status === "connected" && !done && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => liveConversation.setMuted(!liveConversation.isMuted)} className="h-10 rounded-md border px-4 text-sm font-semibold">{liveConversation.isMuted ? "Unmute microphone" : "Mute microphone"}</button>
              <button type="button" onClick={() => void endLiveInterview()} className="h-10 rounded-md bg-destructive px-4 text-sm font-semibold text-destructive-foreground">End interview</button>
            </div>}
            {liveConversation.status !== "connected" && !liveStarting && !done && <button type="button" onClick={() => void startLiveInterview()} className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">Start live interview</button>}
            {liveConversation.status === "connected" && <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); sendLiveText(); }}><input value={liveText} onChange={(event) => { setLiveText(event.target.value); liveConversation.sendUserActivity(); }} placeholder="Or type an answer…" className="h-10 min-w-0 flex-1 rounded-md border bg-transparent px-3 text-sm" aria-label="Type an interview answer" /><button type="submit" disabled={!liveText.trim()} className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-50">Send text</button></form>}
            {!done && liveConversation.status !== "connected" && history.some((message) => message.role === "candidate") && <button type="button" onClick={() => void finish()} disabled={busy} className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-50">{busy ? "Scoring…" : "Get feedback from answers so far"}</button>}
            {done && <button type="button" onClick={() => void finish()} disabled={busy || !history.some((message) => message.role === "candidate")} className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Scoring your interview…" : "Get my feedback"}</button>}
            {done && !history.some((message) => message.role === "candidate") && <p className="text-sm text-muted-foreground">There is not enough conversation yet to score. Start another live session or switch to manual practice.</p>}
          </div>
        )}
      </div>

      <div className={interviewMode === "manual" ? "contents" : "hidden"}>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3">
        <span className="text-sm font-medium">Voice interview</span>
        <button
          type="button"
          onClick={() => setVoiceOutput((enabled) => !enabled)}
          className="h-9 rounded-md border px-3 text-sm font-medium"
          aria-pressed={voiceOutput}
        >
          {voiceOutput ? "Turn voice off" : "Read questions aloud"}
        </button>
        <span className="text-xs text-muted-foreground">
          {speechOutputSupported ? "Spoken questions enabled" : "Spoken questions may not be available in this browser"}
        </span>
      </div>

      <div className="mt-6 space-y-4">
        {history.map((m, i) => (
          <div key={i} className={m.role === "candidate" ? "ml-auto max-w-[85%] rounded-lg border border-border bg-ink px-4 py-3 text-ink-foreground" : "max-w-[85%] rounded-lg border bg-card px-4 py-3"}>
            <p className="mb-1 text-xs font-semibold opacity-70">{m.role === "candidate" ? "You" : "Hiring manager"}</p>
            <p className="whitespace-pre-wrap text-sm">{m.text}</p>
            {m.role === "interviewer" && speechOutputSupported && (
              <button
                type="button"
                onClick={() => {
                  window.speechSynthesis.cancel();
                  const utterance = new SpeechSynthesisUtterance(m.text);
                  utterance.lang = "en-US";
                  window.speechSynthesis.speak(utterance);
                }}
                className="mt-2 text-xs font-semibold text-primary underline"
              >
                Play question again
              </button>
            )}
          </div>
        ))}
        {busy && <p className="text-sm text-muted-foreground">Thinking…</p>}
        {err && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
        <div ref={end} />
      </div>

      {done ? (
        <button onClick={finish} disabled={busy} className="mt-6 h-11 rounded-md bg-primary font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Scoring your interview…" : "Get my feedback"}</button>
      ) : (
        <div className="sticky bottom-4 mt-6 rounded-lg border bg-card p-3 shadow-lg">
          <p className="mb-2 text-sm font-semibold">{listening ? "Listening — speak your answer" : "Answer out loud"} <span className="font-normal text-muted-foreground">· Question {Math.min(5, Math.max(1, history.filter((m) => m.role === "interviewer").length))} of 5</span></p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={listening ? stopListening : startListening}
              disabled={busy || history.length === 0}
              className={`h-10 rounded-md px-4 text-sm font-semibold disabled:opacity-50 ${listening ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground"}`}
            >
              {listening ? "Stop microphone" : "Start microphone"}
            </button>
            <button
              type="button"
              onClick={submitAnswer}
              disabled={busy || !answer.trim() || history.length === 0}
              className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-50"
            >
              Send answer
            </button>
            <button type="button" disabled={busy || history.length === 0} onClick={() => { const h: Msg[] = [...history, { role: "candidate", text: "(skipped)" }]; setHistory(h); void next(h); }} className="h-10 rounded-md border px-4 text-sm font-semibold disabled:opacity-50">Skip question</button>
          </div>
          {voiceError && <p role="status" className="mt-2 text-sm text-destructive">{voiceError}</p>}
          <label htmlFor="interview-answer" className="mt-4 block text-xs font-medium text-muted-foreground">
            Transcript / optional typed answer
          </label>
          <textarea
            id="interview-answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            rows={3}
            placeholder="Your spoken answer will appear here. You can also type instead."
            className="mt-1 w-full resize-y rounded-md border bg-transparent p-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            disabled={busy || history.length === 0}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Microphone speech recognition may be processed by your browser provider. This prototype does not save an audio recording.
          </p>
          {latestQuestion && <p className="mt-2 text-xs text-muted-foreground">Tip: use Situation, Task, Action, Result (STAR) to structure your answer.</p>}
        </div>
      )}
      </div>
    </div>
  );
}
