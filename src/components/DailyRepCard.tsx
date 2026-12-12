import { useEffect, useRef, useState } from "react";
import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { Check, Mic, Timer } from "lucide-react";
import {
  buildDailyRepPrompt,
  questionForDay,
  recordDailyRep,
  repAnswerCounts,
  repDoneOn,
  todayKey,
  wordCount,
  REP_MIN_WORDS,
  REP_SECONDS,
  REP_VOICE_CAP_SECONDS,
  type DailyQuestion,
} from "@/lib/daily-rep";
import { XP_AWARDS } from "@/lib/gamification";
import {
  appendTranscript,
  requestVoiceToken,
  toTranscriptMsg,
  type InterviewMsg,
} from "@/lib/live-interview";
import { applyAward, engagementOf, type ProgressState } from "@/lib/progress";

type Props = {
  state: ProgressState;
  update: (fn: (s: ProgressState) => ProgressState) => void;
};

/**
 * Daily rep (Tier 3): one 60-second interview question a day. Text is
 * free for everyone; voice is paid and minute-capped server-side
 * (ElevenLabs entitlement + cap flow, fail-closed). Either mode banks
 * the same XP once a day and keeps the streak alive.
 */
export function DailyRepCard({ state, update }: Props) {
  const today = todayKey();
  const question = questionForDay(today);
  const done = repDoneOn(engagementOf(state), today);
  const [answer, setAnswer] = useState("");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  function complete(mode: "text" | "voice", text: string) {
    update((s) =>
      applyAward(
        {
          ...s,
          engagement: recordDailyRep(engagementOf(s), {
            date: today,
            questionId: question.id,
            mode,
            answer: text.slice(0, 2000),
            at: new Date().toISOString(),
          }),
        },
        "daily_rep",
        { dedupeKey: `daily-rep:${today}`, label: "Daily rep complete" },
      ),
    );
    setMessage(`Rep banked — +${XP_AWARDS.daily_rep} XP and your streak stays alive.`);
  }

  function startTimer() {
    if (timer.current) clearInterval(timer.current);
    setSecondsLeft(REP_SECONDS);
    timer.current = setInterval(() => {
      setSecondsLeft((current) => {
        if (current === null || current <= 1) {
          if (timer.current) clearInterval(timer.current);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
  }

  function submitText() {
    if (!repAnswerCounts(answer)) {
      setMessage(
        `Give it a little more — at least ${REP_MIN_WORDS} words (you have ${wordCount(answer)}). One real example beats a slogan.`,
      );
      return;
    }
    if (timer.current) clearInterval(timer.current);
    complete("text", answer.trim());
  }

  return (
    <article className="rounded-2xl border border-border bg-card p-5" aria-label="Daily rep">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Timer className="h-5 w-5 text-primary" aria-hidden="true" />
        Daily rep · 60 seconds · +{XP_AWARDS.daily_rep} XP
      </p>
      <p className="mt-3 text-lg font-bold leading-snug">“{question.prompt}”</p>
      <p className="mt-1 text-sm text-muted-foreground">{question.focus}</p>

      {done ? (
        <div className="mt-4 rounded-lg border border-success/40 bg-success/5 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Check className="h-4 w-4 text-success" aria-hidden="true" />
            Done today ({done.mode}) — streak protected.
          </p>
          {done.answer && (
            <p className="mt-2 line-clamp-3 text-sm leading-6 text-muted-foreground">
              {done.answer}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            A fresh question lands tomorrow. Want more? Run a full mock in Interview Prep.
          </p>
        </div>
      ) : (
        <>
          <label className="mt-4 block text-sm font-medium" htmlFor="daily-rep-answer">
            Your answer (free, text)
          </label>
          <textarea
            id="daily-rep-answer"
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="Answer like you are in the room: situation, what you did, result…"
            className="mt-2 w-full rounded-md border bg-background p-3 text-sm leading-6"
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={startTimer}
              className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-semibold hover:bg-muted"
            >
              <Timer className="h-4 w-4" aria-hidden="true" />
              {secondsLeft === null
                ? "Start 60s timer"
                : secondsLeft > 0
                  ? `${secondsLeft}s left`
                  : "Time — wrap it up"}
            </button>
            <button
              type="button"
              onClick={submitText}
              className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Bank my rep
            </button>
            <span className="text-xs tabular-nums text-muted-foreground">
              {wordCount(answer)} words · {REP_MIN_WORDS}+ counts
            </span>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            The timer is a guide, not a lockout — finishing a thought always counts. Your answer is
            saved to your account so your streak and weekly recap can count it.
          </p>

          {state.plan === "pro" ? (
            <DailyRepVoice question={question} onComplete={(text) => complete("voice", text)} />
          ) : (
            <p className="mt-4 flex items-start gap-2 rounded-lg border bg-background p-3 text-xs leading-5 text-muted-foreground">
              <Mic className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Prefer to say it out loud? Voice reps are part of paid plans (they use capped voice
              minutes). The text rep above is free every day and banks the same XP and streak.
            </p>
          )}
        </>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {message}
        </p>
      )}
    </article>
  );
}

/**
 * Paid voice rep: one question, hard-capped session. The token issuer
 * enforces Pro + monthly voice cap server-side; if it refuses, we show
 * why and the free text rep remains available. Fail-closed throughout.
 */
function DailyRepVoice({
  question,
  onComplete,
}: {
  question: DailyQuestion;
  onComplete: (transcript: string) => void;
}) {
  return (
    <ConversationProvider>
      <DailyRepVoiceInner question={question} onComplete={onComplete} />
    </ConversationProvider>
  );
}

function DailyRepVoiceInner({
  question,
  onComplete,
}: {
  question: DailyQuestion;
  onComplete: (transcript: string) => void;
}) {
  const [phase, setPhase] = useState<"ready" | "connecting" | "live" | "error">("ready");
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState<InterviewMsg[]>([]);
  const transcriptRef = useRef<InterviewMsg[]>([]);
  const startingRef = useRef(false);
  const capTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedRef = useRef(false);

  const conversation = useConversation({
    onMessage: (m) => {
      const next = appendTranscript(transcriptRef.current, toTranscriptMsg(m));
      transcriptRef.current = next;
      setTranscript(next);
    },
    onError: (message) => {
      setError(message || "The voice connection had a problem. The text rep is still free.");
      startingRef.current = false;
      setPhase("error");
    },
    onDisconnect: () => {
      startingRef.current = false;
      if (capTimer.current) clearTimeout(capTimer.current);
      finish();
    },
  });
  const convRef = useRef(conversation);
  convRef.current = conversation;
  useEffect(
    () => () => {
      if (capTimer.current) clearTimeout(capTimer.current);
      try {
        if (convRef.current.status !== "disconnected") convRef.current.endSession();
      } catch {
        /* ignore */
      }
    },
    [],
  );

  function candidateWords(): string {
    return transcriptRef.current
      .filter((m) => m.role === "candidate")
      .map((m) => m.text)
      .join(" ")
      .trim();
  }

  function finish() {
    if (completedRef.current) return;
    const spoken = candidateWords();
    if (repAnswerCounts(spoken)) {
      completedRef.current = true;
      onComplete(spoken);
    } else if (phase === "live" || transcriptRef.current.length > 0) {
      setError(
        "That rep was too short to count. Try voice again, or bank today's rep with the free text answer above.",
      );
      setPhase("error");
    }
  }

  async function start() {
    if (startingRef.current || phase === "connecting" || phase === "live") return;
    startingRef.current = true;
    completedRef.current = false;
    setError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof RTCPeerConnection === "undefined"
    ) {
      setError("This browser doesn't support live voice. The text rep above is free.");
      startingRef.current = false;
      setPhase("error");
      return;
    }
    setPhase("connecting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      setError("Microphone access was denied. Allow it in browser settings, or use the text rep.");
      startingRef.current = false;
      setPhase("error");
      return;
    }
    try {
      const { token, userId } = await requestVoiceToken({}, "daily_rep");
      transcriptRef.current = [];
      setTranscript([]);
      conversation.startSession({
        conversationToken: token,
        connectionType: "webrtc",
        userId,
        overrides: {
          agent: { prompt: { prompt: buildDailyRepPrompt(question) }, language: "en" },
        },
      });
      setPhase("live");
      // Hard cap protects the voice-minute budget: 60s answer + greeting/close.
      if (capTimer.current) clearTimeout(capTimer.current);
      capTimer.current = setTimeout(() => {
        try {
          convRef.current.endSession();
        } catch {
          /* already closed */
        }
        finish();
      }, REP_VOICE_CAP_SECONDS * 1000);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Couldn't start the voice rep. The text rep is still free.",
      );
      startingRef.current = false;
      setPhase("error");
    }
  }

  function end() {
    if (capTimer.current) clearTimeout(capTimer.current);
    try {
      conversation.endSession();
    } catch {
      /* already closed */
    }
    finish();
  }

  return (
    <div className="mt-4 rounded-lg border bg-background p-3">
      <div className="flex flex-wrap items-center gap-3">
        {(phase === "ready" || phase === "error") && (
          <button
            type="button"
            onClick={() => void start()}
            className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-semibold hover:bg-muted"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            {phase === "error" ? "Retry voice rep" : "Answer by voice (paid)"}
          </button>
        )}
        {phase === "connecting" && (
          <span className="text-sm text-muted-foreground">Connecting…</span>
        )}
        {phase === "live" && (
          <>
            <span className="text-sm font-medium" role="status">
              {conversation.isSpeaking ? "Coach speaking…" : "Listening — your 60 seconds"}
            </span>
            <button
              type="button"
              onClick={end}
              className="h-10 rounded-md bg-destructive px-4 text-sm font-semibold text-destructive-foreground"
            >
              End rep
            </button>
          </>
        )}
      </div>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Voice uses your plan's capped minutes (a rep reserves 2). Speech is processed by ElevenLabs;
        this app stores only the transcript text of your answer, never audio.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {transcript.length > 0 && phase === "live" && (
        <div className="mt-3 space-y-2">
          {transcript.map((m, i) => (
            <p key={i} className="text-sm leading-6">
              <span className="font-semibold">{m.role === "candidate" ? "You: " : "Coach: "}</span>
              {m.text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
