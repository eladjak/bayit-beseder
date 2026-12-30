"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Home,
  Loader2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  User,
  AlertCircle,
} from "lucide-react";
import { signUp, signInWithGoogle } from "@/lib/auth";
import { clearFirstWeekConfirmReturn, markFirstWeekConfirmReturn } from "@/lib/first-week/resume";
import { getPendingInvitePath } from "@/lib/pending-invite";
import { toast } from "sonner";
import { useTranslation } from "@/hooks/useTranslation";
import { ConsentChecks, type ConsentChecksHandle, type ConsentErrors, type ConsentValues } from "@/components/privacy/ConsentChecks";

export function RegisterForm({ firstWeek = false }: { firstWeek?: boolean }) {
  const router = useRouter();
  const loginPath = firstWeek ? "/login?next=/first-week" : "/login";
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { t, locale } = useTranslation();
  const [consent, setConsent] = useState<ConsentValues>({ age: false, privacy: false, terms: false });
  const [consentErrors, setConsentErrors] = useState<ConsentErrors>({});
  const consentRef = useRef<ConsentChecksHandle>(null);

  // Every failure used to go to a toast only: no focus move, nothing tied to
  // the field, and an empty submit hit a bare `return` that said nothing at all.
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string; confirmPassword?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();

    const next: typeof errors = {};
    if (!name.trim()) next.name = t("auth.errors.nameRequired");
    if (!email.trim()) next.email = t("auth.errors.emailRequired");
    else if (!looksLikeEmail(email)) next.email = t("auth.errors.emailInvalid");
    if (!password) next.password = t("auth.errors.passwordRequired");
    else if (password.length < 6) next.password = t("auth.errors.passwordTooShort");
    if (!confirmPassword) next.confirmPassword = t("auth.errors.confirmPasswordRequired");
    else if (password && password !== confirmPassword) next.confirmPassword = t("auth.errors.passwordsDoNotMatch");

    const cErr: ConsentErrors = {};
    if (!consent.age) cErr.age = t("privacy.register.errAge");
    if (!(consent.privacy && consent.terms)) cErr.privacy = t("privacy.register.errAgree");
    setConsentErrors(cErr);

    if (next.name || next.email || next.password || next.confirmPassword) {
      setErrors(next);
      // Focus the FIRST invalid field, in DOM order.
      const first = next.name ? nameRef : next.email ? emailRef : next.password ? passwordRef : confirmRef;
      first.current?.focus();
      return;
    }
    setErrors({});
    if (cErr.age || cErr.privacy) {
      consentRef.current?.focusFirstInvalid(cErr);
      return;
    }

    setLoading(true);
    const result = await signUp(email, password, name, { firstWeek });
    setLoading(false);

    if (result.error) {
      toast.error(result.error);
      return;
    }

    // Signed in right away (no email confirmation): record the consent now.
    // Otherwise the privacy gate asks once, at the first sign-in (ConsentGuard).
    if (result.data?.email_confirmed_at) {
      try {
        await fetch("/api/privacy/consent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ageConfirmed: true,
            privacyAccepted: true,
            termsAccepted: true,
            locale: locale === "en" ? "en" : "he",
            source: "register",
          }),
        });
      } catch {
        // The app-level gate will ask again; nothing is lost.
      }
    }

    // Check if email confirmation is needed
    if (result.data && !result.data.email_confirmed_at) {
      if (firstWeek) {
        markFirstWeekConfirmReturn();
      } else {
        clearFirstWeekConfirmReturn();
      }
      toast.success("נרשמתם בהצלחה! בדקו את המייל לאימות החשבון.");
      router.push(loginPath);
    } else {
      clearFirstWeekConfirmReturn();
      toast.success("נרשמתם בהצלחה!");
      router.push(getPendingInvitePath() ?? (firstWeek ? "/first-week" : "/dashboard"));
    }
  }

  async function handleGoogleLogin() {
    setGoogleLoading(true);
    const result = await signInWithGoogle(getPendingInvitePath() ?? (firstWeek ? "/first-week" : undefined));
    if (result.error) {
      toast.error(result.error);
      setGoogleLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-6 bg-background">
      <div className="w-full max-w-sm flex flex-col items-center gap-6">
        {/* Logo & Title */}
        <div className="flex flex-col items-center gap-3">
          <div className="w-20 h-20 rounded-2xl bg-primary flex items-center justify-center">
            <Home className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-foreground">{t("auth.registerTitle")}</h1>
          <p className="text-muted text-center">
            צרו חשבון והתחילו לנהל
            <br />
            את הבית ביחד
          </p>
        </div>

        {/* Registration Form */}
        <form onSubmit={handleRegister} className="w-full space-y-3" noValidate>
          <div>
            <label htmlFor="reg-name" className="sr-only">{t("auth.fullName")}</label>
            <div className="relative">
              <User className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
              <input
                id="reg-name"
                ref={nameRef}
                type={"text"}
                placeholder={t("auth.fullName")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "reg-name-error" : undefined}
                className={`w-full bg-surface border rounded-xl pe-10 ps-4 py-3 text-sm focus:outline-none ${errors.name ? "border-danger focus:border-danger" : "border-border focus:border-primary"}`}
                autoComplete="name"
              />
            </div>
            {errors.name && (
              <p id="reg-name-error" role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
                <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                <span>{errors.name}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reg-email" className="sr-only">{t("auth.email")}</label>
            <div className="relative">
              <Mail className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
              <input
                id="reg-email"
                ref={emailRef}
                type={"email"}
                placeholder={t("auth.email")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "reg-email-error" : undefined}
                className={`w-full bg-surface border rounded-xl px-10 py-3 text-sm focus:outline-none ${errors.email ? "border-danger focus:border-danger" : "border-border focus:border-primary"}`}
                dir="ltr"
                autoComplete="email"
              />
            </div>
            {errors.email && (
              <p id="reg-email-error" role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
                <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                <span>{errors.email}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reg-password" className="sr-only">{t("auth.password")}</label>
            <div className="relative">
              <Lock className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
              <input
                id="reg-password"
                ref={passwordRef}
                type={showPassword ? "text" : "password"}
                placeholder={t("auth.password")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={errors.password ? "reg-password-error" : undefined}
                className={`w-full bg-surface border rounded-xl pe-10 ps-10 py-3 text-sm focus:outline-none ${errors.password ? "border-danger focus:border-danger" : "border-border focus:border-primary"}`}
                dir="ltr"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                aria-pressed={showPassword}
                className="absolute start-3 top-1/2 -translate-y-1/2 text-muted hover:text-foreground"
              >
                {showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
              </button>
            </div>
            {errors.password && (
              <p id="reg-password-error" role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
                <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                <span>{errors.password}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reg-confirm" className="sr-only">{t("auth.confirmPassword")}</label>
            <div className="relative">
              <Lock className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
              <input
                id="reg-confirm"
                ref={confirmRef}
                type={showPassword ? "text" : "password"}
                placeholder={t("auth.confirmPassword")}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                aria-invalid={errors.confirmPassword ? true : undefined}
                aria-describedby={errors.confirmPassword ? "reg-confirm-error" : undefined}
                className={`w-full bg-surface border rounded-xl px-10 py-3 text-sm focus:outline-none ${errors.confirmPassword ? "border-danger focus:border-danger" : "border-border focus:border-primary"}`}
                dir="ltr"
                autoComplete="new-password"
              />
            </div>
            {errors.confirmPassword && (
              <p id="reg-confirm-error" role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
                <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                <span>{errors.confirmPassword}</span>
              </p>
            )}
          </div>

          <ConsentChecks
            ref={consentRef}
            idPrefix="reg"
            variant="two"
            values={consent}
            errors={consentErrors}
            disabled={loading}
            onChange={(v) => {
              setConsent(v);
              setConsentErrors({});
            }}
          />

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-primary text-white rounded-xl font-medium text-sm hover:bg-primary-dark transition-colors disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin mx-auto" />
            ) : (
              t("auth.registerButton")
            )}
          </button>
        </form>

        {/* Divider */}
        <div className="w-full flex items-center gap-3">
          <div className="flex-1 h-px bg-border" />
          <span className="text-xs text-muted">{t("auth.orDivider")}</span>
          <div className="flex-1 h-px bg-border" />
        </div>

        {/* Google OAuth */}
        <button
          onClick={handleGoogleLogin}
          disabled={googleLoading}
          className="w-full flex items-center justify-center gap-3 px-6 py-3 bg-surface border border-border rounded-xl font-medium text-foreground hover:bg-surface-hover transition-colors disabled:opacity-50 text-sm"
        >
          {googleLoading ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
          )}
          {googleLoading ? t("common.loading") : t("auth.registerWithGoogle")}
        </button>

        {/* Login Link */}
        <p className="text-sm text-muted">
          {t("auth.hasAccount")}{" "}
          <Link
            href={loginPath}
            className="text-primary font-medium hover:underline"
          >
            {t("common.login")}
          </Link>
        </p>

        <p className="text-xs text-muted text-center">{t("privacy.register.googleNote")}</p>
      </div>
    </div>
  );
}
