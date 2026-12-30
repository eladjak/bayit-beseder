"use client";

import { useState, useRef, Suspense } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Mail, Lock, Eye, EyeOff, Sparkles, AlertCircle } from "lucide-react";
import { signIn, signInWithGoogle, resetPassword } from "@/lib/auth";
import { toast } from "sonner";
import { useTranslation } from "@/hooks/useTranslation";
import { trackEvent } from "@/lib/analytics";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center bg-background">
          <Loader2 className="w-8 h-8 text-primary animate-spin" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showReset, setShowReset] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const { t } = useTranslation();

  // Submission errors, per field plus a form-level one. Previously every failure
  // went to a toast and nothing else: no focus move, nothing tied to the field,
  // and the submit button sat disabled while the form was empty, so a keyboard
  // user pressing it got silence and no reason.
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const resetEmailRef = useRef<HTMLInputElement>(null);
  const [resetError, setResetError] = useState("");

  const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  const errorParam = searchParams.get("error");
  const resetDone = searchParams.get("reset") === "true";
  const firstWeek = searchParams.get("next") === "/first-week";

  function getPostLoginRedirect(): string {
    if (typeof window !== "undefined") {
      const pendingInvite = localStorage.getItem("bayit-pending-invite");
      if (pendingInvite) {
        return `/invite/${pendingInvite}`;
      }
    }
    return firstWeek ? "/first-week" : "/dashboard";
  }

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();

    // Validate first, name the field, and put the caret in it. A message the
    // user has to go looking for is a message a screen-reader user never finds.
    const next: { email?: string; password?: string } = {};
    if (!email.trim()) next.email = t("auth.errors.emailRequired");
    else if (!looksLikeEmail(email)) next.email = t("auth.errors.emailInvalid");
    if (!password) next.password = t("auth.errors.passwordRequired");

    if (next.email || next.password) {
      setErrors(next);
      (next.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setErrors({});

    setLoading(true);
    const result = await signIn(email, password);
    setLoading(false);

    if (result.error) {
      setErrors({ form: result.error });
      toast.error(result.error);
      emailRef.current?.focus();
      return;
    }

    trackEvent("login", { method: "email" });
    router.push(getPostLoginRedirect());
  }

  async function handleGoogleLogin() {
    setGoogleLoading(true);
    const pendingInvite =
      typeof window !== "undefined"
        ? localStorage.getItem("bayit-pending-invite")
        : null;
    const result = await signInWithGoogle(
      pendingInvite ? `/invite/${pendingInvite}` : firstWeek ? "/first-week" : undefined
    );
    if (result.error) {
      toast.error(result.error);
      setGoogleLoading(false);
    } else {
      trackEvent("login", { method: "google" });
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();

    if (!resetEmail.trim() || !looksLikeEmail(resetEmail)) {
      setResetError(
        !resetEmail.trim() ? t("auth.errors.emailRequired") : t("auth.errors.emailInvalid"),
      );
      resetEmailRef.current?.focus();
      return;
    }
    setResetError("");

    setLoading(true);
    const result = await resetPassword(resetEmail);
    setLoading(false);

    if (result.error) {
      setResetError(result.error);
      toast.error(result.error);
      resetEmailRef.current?.focus();
      return;
    }

    toast.success(t("auth.resetSent"));
    setShowReset(false);
    setResetEmail("");
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-6 py-8 relative overflow-y-auto overflow-x-hidden">
      {/* Animated gradient background */}
      <div className="absolute inset-0 gradient-hero opacity-90" />

      {/* Decorative floating shapes */}
      <div className="absolute top-20 right-10 w-20 h-20 rounded-full bg-white/10" />
      <div className="absolute bottom-32 left-8 w-14 h-14 rounded-2xl bg-white/10" style={{ animationDelay: "1s" }} />
      <div className="absolute top-40 left-16 w-8 h-8 rounded-full bg-white/15" style={{ animationDelay: "2s" }} />

      <div className="w-full max-w-sm flex flex-col items-center gap-5 relative z-10">
        {/* Logo & Title */}
        <div data-joy-restore="login" className="flex flex-col items-center gap-3 mb-2">
          <Image
            src="/illustrations/welcome-home.jpg"
            alt={t("auth.welcome")}
            width={96}
            height={96}
            priority
            sizes="96px"
            className="w-24 h-24 rounded-2xl object-cover shadow-lg shadow-black/20 border-2 border-white/30"
          />
          <h1 className="text-3xl font-bold text-white">בית בסדר</h1>
          <p className="text-white/90 text-center text-sm">
            ניהול תחזוקת הבית המשותף
            <br />
            <span className="flex items-center justify-center gap-1 mt-1">
              <Sparkles className="w-3.5 h-3.5" />
              בקלות, בכיף ויחד
              <Sparkles className="w-3.5 h-3.5" />
            </span>
          </p>
        </div>

        {/* Glass Card */}
        <div className="w-full rounded-2xl bg-white/90 dark:bg-surface/95 backdrop-blur-xl p-6 shadow-xl shadow-black/10 dark:shadow-black/40 border border-white/50 dark:border-border space-y-4">
          {/* Error / Success Messages */}
          {/* These land after an OAuth redirect, so the user arrives with the
              message already on screen and never hears it announced otherwise. */}
          {errorParam === "auth" && (
            <div role="alert" className="w-full bg-danger/10 border border-danger/20 text-danger text-sm rounded-xl px-4 py-3 text-center">
              {t("common.error")}. {t("common.retry")}.
            </div>
          )}
          {resetDone && (
            <div role="status" className="w-full bg-success/10 border border-success/20 text-success text-sm rounded-xl px-4 py-3 text-center">
              {t("common.success")}!
            </div>
          )}

          {/* Password Reset Modal */}
          {showReset ? (
            <form onSubmit={handleResetPassword} className="space-y-3" noValidate>
              <h2 className="text-lg font-semibold text-foreground text-center">
                {t("auth.resetPassword")}
              </h2>
              <p className="text-sm text-muted text-center">
                {t("auth.resetPassword")}
              </p>
              <div>
                <label htmlFor="reset-email" className="sr-only">
                  {t("auth.email")}
                </label>
                <div className="relative">
                  <Mail className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
                  <input
                    id="reset-email"
                    ref={resetEmailRef}
                    type="email"
                    placeholder={t("auth.email")}
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    aria-invalid={resetError ? true : undefined}
                    aria-describedby={resetError ? "reset-email-error" : undefined}
                    className={`w-full bg-background/60 dark:bg-background/80 border rounded-xl px-10 py-3 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 transition-all ${
                      resetError
                        ? "border-danger focus:border-danger focus:ring-danger/20"
                        : "border-border focus:border-primary focus:ring-primary/20"
                    }`}
                    dir="ltr"
                  />
                </div>
                {resetError && (
                  <p id="reset-email-error" role="alert" className="flex items-start gap-1.5 mt-1.5 text-xs text-danger">
                    <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                    <span>{resetError}</span>
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 gradient-primary text-white rounded-2xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50 shadow-md shadow-primary/20"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                ) : (
                  t("auth.resetPassword")
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowReset(false)}
                className="w-full text-sm text-muted hover:text-foreground transition-colors"
              >
                {t("common.back")}
              </button>
            </form>
          ) : (
            <>
              {/* Email/Password Form */}
              <form onSubmit={handleEmailLogin} className="space-y-3" noValidate>
                {errors.form && (
                  <p
                    role="alert"
                    className="flex items-start gap-1.5 bg-danger/10 border border-danger/30 text-danger text-sm rounded-xl px-3 py-2"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{errors.form}</span>
                  </p>
                )}
                <div>
                  {/* Visually hidden: the design carries the name in the icon and
                      placeholder, but a placeholder disappears the moment you
                      type and is not a reliable accessible name. */}
                  <label htmlFor="login-email" className="sr-only">
                    {t("auth.email")}
                  </label>
                  <div className="relative">
                    <Mail className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
                    <input
                      id="login-email"
                      ref={emailRef}
                      type="email"
                      placeholder={t("auth.email")}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      aria-invalid={errors.email ? true : undefined}
                      aria-describedby={errors.email ? "login-email-error" : undefined}
                      className={`w-full bg-background/60 dark:bg-background/80 border rounded-xl px-10 py-3 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 transition-all ${
                        errors.email
                          ? "border-danger focus:border-danger focus:ring-danger/20"
                          : "border-border focus:border-primary focus:ring-primary/20"
                      }`}
                      dir="ltr"
                      autoComplete="email"
                    />
                  </div>
                  {errors.email && (
                    <p
                      id="login-email-error"
                      role="alert"
                      className="flex items-start gap-1.5 mt-1.5 text-xs text-danger"
                    >
                      <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                      <span>{errors.email}</span>
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="login-password" className="sr-only">
                    {t("auth.password")}
                  </label>
                  <div className="relative">
                    <Lock className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
                    <input
                      id="login-password"
                      ref={passwordRef}
                      type={showPassword ? "text" : "password"}
                      placeholder={t("auth.password")}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      aria-invalid={errors.password ? true : undefined}
                      aria-describedby={errors.password ? "login-password-error" : undefined}
                      className={`w-full bg-background/60 dark:bg-background/80 border rounded-xl pe-10 ps-10 py-3 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 transition-all ${
                        errors.password
                          ? "border-danger focus:border-danger focus:ring-danger/20"
                          : "border-border focus:border-primary focus:ring-primary/20"
                      }`}
                      dir="ltr"
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                      aria-pressed={showPassword}
                      className="absolute start-3 top-1/2 -translate-y-1/2 text-muted hover:text-foreground"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {errors.password && (
                    <p
                      id="login-password-error"
                      role="alert"
                      className="flex items-start gap-1.5 mt-1.5 text-xs text-danger"
                    >
                      <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
                      <span>{errors.password}</span>
                    </p>
                  )}
                </div>

                {/* Deliberately NOT disabled on empty fields. A disabled submit
                    button is the silence this whole change is about: it tells a
                    keyboard user nothing about what is missing or why. Submit,
                    then say what is wrong. */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 gradient-primary text-white rounded-2xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50 shadow-md shadow-primary/20"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                  ) : (
                    t("auth.loginButton")
                  )}
                </button>
              </form>

              {/* Forgot Password */}
              <button
                onClick={() => setShowReset(true)}
                className="w-full text-sm text-primary hover:underline"
              >
                {t("auth.forgotPassword")}
              </button>

              {/* Divider */}
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-border" />
                <span className="text-xs text-muted">{t("auth.orDivider")}</span>
                <div className="flex-1 h-px bg-border" />
              </div>

              {/* Google OAuth */}
              <button
                onClick={handleGoogleLogin}
                disabled={googleLoading}
                className="w-full flex items-center justify-center gap-3 px-6 py-3 bg-white dark:bg-surface border border-border rounded-xl font-medium text-foreground hover:bg-surface-hover transition-all disabled:opacity-50 text-sm shadow-sm"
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
                {googleLoading ? t("common.loading") : t("auth.loginWithGoogle")}
              </button>

              {/* Register Link */}
              <p className="text-sm text-muted text-center">
                {t("auth.noAccount")}{" "}
                <Link
                  href={firstWeek ? "/register?next=/first-week" : "/register"}
                  className="text-primary font-medium hover:underline"
                >
                  {t("common.register")}
                </Link>
              </p>
            </>
          )}
        </div>

        <p className="text-xs text-white/90 text-center">
          לפני הכניסה לאפליקציה נבקש אישור ל
          <Link href="/privacy" className="underline underline-offset-2">מדיניות הפרטיות</Link>
          {" "}ול
          <Link href="/terms" className="underline underline-offset-2">תנאי השימוש</Link>
        </p>
      </div>
    </div>
  );
}
