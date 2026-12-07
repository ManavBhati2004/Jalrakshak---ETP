"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, Circle, ClipboardCheck, Eye, EyeOff, FileCheck2, KeyRound, Mail, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { JalRakshakLogo } from "@/components/shared/logo";
import { useAuthStore } from "@/lib/store/auth";
import { useAccountsStore } from "@/lib/store/accounts";
import { PASSWORD_RULES } from "@/lib/password-rules";
import { EMAIL_MAX, FACTORY_NAME_MAX, validateSelfRegistration, type SelfRegistrationField } from "@/lib/data/self-registration";
import { cn } from "@/lib/utils";

const STEPS = [
  { icon: UserPlus, text: "Register with your factory name, Gmail ID and a password" },
  { icon: ClipboardCheck, text: "File your daily logbook straight away" },
  { icon: FileCheck2, text: "Add your registration details and documents whenever you are ready" },
];

/**
 * A factory registers itself: only its name, Gmail ID and a password. The server creates the unit
 * and its login (app/api/register); the factory is then signed in and lands on its dashboard.
 */
export default function RegisterPage() {
  const router = useRouter();
  const login = useAuthStore((s) => s.login);
  const isAuthed = useAuthStore((s) => s.isAuthed);
  const authReady = useAuthStore((s) => s.authReady);
  const authenticate = useAccountsStore((s) => s.authenticate);

  const [values, setValues] = useState<Record<SelfRegistrationField, string>>({ name: "", email: "", password: "" });
  const [touched, setTouched] = useState<Partial<Record<SelfRegistrationField, boolean>>>({});
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);

  // Already signed in: nothing to register here.
  useEffect(() => {
    if (authReady && isAuthed && !busy) router.replace("/dashboard");
  }, [authReady, isAuthed, busy, router]);

  const check = validateSelfRegistration(values);
  const errorOf = (f: SelfRegistrationField) =>
    serverError?.field === f ? serverError.message : tried || touched[f] ? check.errors[f] : undefined;
  const set = (f: SelfRegistrationField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [f]: e.target.value }));
    if (serverError) setServerError(null);
  };
  const blur = (f: SelfRegistrationField) => () => setTouched((t) => ({ ...t, [f]: true }));

  const submit = async () => {
    setTried(true);
    setServerError(null);
    if (!check.ok || busy) return;
    setBusy(true);
    let res: Response;
    let data: { ok?: boolean; error?: string; field?: string; industryId?: string } | null = null;
    try {
      res = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(check.value),
      });
      data = await res.json().catch(() => null);
    } catch {
      setServerError({ message: "Network error. Check your connection and try again." });
      setBusy(false);
      return;
    }
    if (!res.ok || !data?.ok || !data.industryId) {
      setServerError({ message: data?.error ?? "Could not register. Try again.", field: data?.field });
      setBusy(false);
      return;
    }
    const user = await authenticate(check.value.email, check.value.password);
    if (!user) {
      setServerError({ message: `Your factory is registered (${data.industryId}), but signing in failed. Sign in with your Gmail ID and password.` });
      setBusy(false);
      return;
    }
    toast.success(`Registered as ${data.industryId}`, { description: "You can file your daily logbook now. Complete your registration from My Registration." });
    login(user.role, user.industryId);
    router.push("/dashboard");
  };

  const pw = values.password;

  return (
    <div className="grid min-h-screen lg:grid-cols-[0.95fr_1.05fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-600 to-blue-700 p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute inset-0 bg-grid-cyan opacity-25" />
        <div
          className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(139,92,246,0.55), transparent 70%)" }}
        />
        <div className="relative z-10">
          <JalRakshakLogo tone="light" size={40} />
        </div>
        <div className="relative z-10">
          <h1 className="font-display text-4xl font-extrabold leading-tight">
            Register
            <br />
            Your Factory
          </h1>
          <p className="mt-4 max-w-sm text-white/80">Start reporting to the Monitoring Body in minutes. Nothing else is needed to begin.</p>
          <ol className="mt-8 space-y-3">
            {STEPS.map((s) => (
              <li key={s.text} className="flex items-center gap-3 text-sm text-white/90">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur">
                  <s.icon className="h-4 w-4" />
                </span>
                {s.text}
              </li>
            ))}
          </ol>
        </div>
        <div className="relative z-10 text-xs text-white/60">© {new Date().getFullYear()} JalRakshak — ETP Monitoring</div>
      </div>

      {/* Form panel */}
      <div className="relative flex flex-col bg-gradient-to-b from-white via-indigo-50/40 to-violet-50/60 px-5 py-8 sm:px-10">
        <div className="flex items-center justify-between">
          <Button asChild variant="ghost" size="sm" className="h-9 gap-1.5 px-3 text-slate-500">
            <Link href="/">
              <ArrowLeft className="h-4 w-4" />
              Home
            </Link>
          </Button>
          <Link href="/login" className="text-sm font-medium text-indigo-700 hover:underline">
            Sign in
          </Link>
        </div>

        <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-6">
          <div className="lg:hidden">
            <JalRakshakLogo size={36} />
          </div>

          <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Register your factory</h2>
          <p className="mt-1.5 text-sm text-slate-500">
            Three details to start. You can file your daily logbook right away, and complete your registration details and documents later.
          </p>

          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="mt-6 space-y-4">
              <RField id="reg-name" label="Factory Name" icon={<Building2 className="h-4 w-4" />} error={errorOf("name")}>
                <input
                  id="reg-name"
                  value={values.name}
                  onChange={set("name")}
                  onBlur={blur("name")}
                  maxLength={FACTORY_NAME_MAX}
                  autoComplete="organization"
                  aria-invalid={!!errorOf("name")}
                  className={inputCls}
                  placeholder="e.g. Shree Ganesh Textiles"
                />
              </RField>
              <RField id="reg-email" label="Gmail ID" icon={<Mail className="h-4 w-4" />} error={errorOf("email")} hint="This is your login. Only Gmail addresses are accepted.">
                <input
                  id="reg-email"
                  type="email"
                  inputMode="email"
                  value={values.email}
                  onChange={set("email")}
                  onBlur={blur("email")}
                  maxLength={EMAIL_MAX}
                  autoComplete="email"
                  aria-invalid={!!errorOf("email")}
                  className={inputCls}
                  placeholder="yourfactory@gmail.com"
                />
              </RField>
              <RField id="reg-password" label="Password" icon={<KeyRound className="h-4 w-4" />} error={errorOf("password")}>
                <div className="relative">
                  <input
                    id="reg-password"
                    type={showPw ? "text" : "password"}
                    value={pw}
                    onChange={set("password")}
                    onBlur={blur("password")}
                    autoComplete="new-password"
                    aria-invalid={!!errorOf("password")}
                    className={inputCls + " pr-10"}
                    placeholder="Choose a password"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
                    aria-label={showPw ? "Hide password" : "Show password"}
                  >
                    {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2" aria-label="Password rules">
                  {PASSWORD_RULES.map((r) => (
                    <li key={r.label} className={cn("flex items-center gap-1.5 text-xs", r.ok(pw) ? "text-emerald-600" : "text-slate-400")}>
                      {r.ok(pw) ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <Circle className="h-3.5 w-3.5 shrink-0" />}
                      {r.label}
                    </li>
                  ))}
                </ul>
              </RField>
            </div>

            {serverError && !serverError.field ? (
              <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-600">
                {serverError.message}
              </p>
            ) : null}

            <Button
              type="submit"
              disabled={busy}
              size="lg"
              className="mt-6 h-12 w-full gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-base font-semibold text-white hover:from-indigo-600/90 hover:to-violet-600/90"
            >
              {busy ? "Registering…" : "Register Factory"}
              {!busy && <ArrowRight className="h-4 w-4" />}
            </Button>
            <p className="mt-4 text-center text-sm text-slate-500">
              Already registered?{" "}
              <Link href="/login" className="font-semibold text-indigo-700 hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}

const inputCls =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-indigo-400 aria-[invalid=true]:border-red-300";

function RField({ id, label, icon, hint, error, children }: { id: string; label: string; icon?: React.ReactNode; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600">
        {icon && <span className="text-slate-400">{icon}</span>}
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-red-500">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}
