"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import KookaLogo from "../../KookaLogo";
import { authClient } from "../../../src/platform/auth-client";
import StaffNotice from "../_components/StaffNotice";
import styles from "../staff.module.css";
import { safeStaffDestination } from "./login-utils";

export default function LoginForm({ destination }: { destination: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = safeStaffDestination(destination);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await authClient.signIn.email({
      email: email.trim(),
      password,
      rememberMe: true,
      callbackURL: target,
    });
    setBusy(false);
    if (result.error) {
      setError("Email atau kata sandi tidak sesuai.");
      return;
    }
    router.replace(target);
    router.refresh();
  }

  return (
    <div className={styles.loginCard}>
      <div className={styles.loginBrand}>
        <KookaLogo className={styles.loginLogo} priority sizes="185px" />
      </div>
      <div className={styles.loginIntro}>
        <span className={styles.eyebrow}>Ruang kerja staf</span>
        <h1>Selamat datang</h1>
        <p>Masuk menggunakan email dan kata sandi akun staf Anda.</p>
      </div>

      <form className={styles.loginForm} onSubmit={submitCredentials}>
        <label>
          Email staf
          <input
            autoComplete="username"
            inputMode="email"
            name="email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="nama@kooka..."
            required
            type="email"
            value={email}
          />
        </label>
        <div className={styles.loginPasswordField}>
          <label htmlFor="staff-password">Kata sandi</label>
          <div className={styles.loginPasswordInput}>
            <input
              autoComplete="current-password"
              id="staff-password"
              minLength={12}
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type={passwordVisible ? "text" : "password"}
              value={password}
            />
            <button
              aria-controls="staff-password"
              aria-label={
                passwordVisible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
              }
              className={styles.loginPasswordToggle}
              onClick={() => setPasswordVisible((visible) => !visible)}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                height="20"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.7"
                viewBox="0 0 24 24"
                width="20"
              >
                <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" />
                <circle cx="12" cy="12" r="2.5" />
                {passwordVisible && <path d="M3 3l18 18" />}
              </svg>
            </button>
          </div>
        </div>
        <StaffNotice
          notice={error ? { tone: "error", message: error } : null}
          onDismiss={() => setError(null)}
        />
        <button className={styles.primaryButton} disabled={busy} type="submit">
          {busy ? "Memeriksa…" : "Masuk ke operasional"}
        </button>
      </form>

      <p className={styles.loginHelp}>
        Kesulitan masuk? Hubungi Owner atau administrator KOOKA untuk reset
        akun.
      </p>
    </div>
  );
}
