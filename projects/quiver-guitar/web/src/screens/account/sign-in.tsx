import { useState, type FormEvent } from 'react';
import { resetPassword, signInWithEmail, signInWithGoogle, signUpWithEmail } from '@/firebase.ts';

const MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'That email and password don’t match an account.',
  'auth/wrong-password': 'That email and password don’t match an account.',
  'auth/user-not-found': 'That email and password don’t match an account.',
  'auth/invalid-email': 'Check the email address.',
  'auth/email-already-in-use': 'That email already has an account. Sign in instead.',
  'auth/weak-password': 'Use at least 6 characters for the password.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, or reset your password.',
  'auth/network-request-failed': 'You’re offline. Check your connection, then try again.',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.',
};
const CLOSED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'];

export function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      if (done) setNotice({ text: done, bad: false });
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (!CLOSED.includes(code)) setNotice({ text: MESSAGES[code] ?? 'That didn’t work. Try again in a moment.', bad: true });
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => signInWithEmail(email.trim(), password));
  };
  const reset = () => {
    if (!email.trim()) return setNotice({ text: 'Type your email first.', bad: true });
    void run(() => resetPassword(email.trim()), 'If that email has an account, a reset link is on its way.');
  };
  const create = () => {
    if (!email.trim() || !password) return setNotice({ text: 'Type an email and a password first.', bad: true });
    void run(() => signUpWithEmail(email.trim(), password));
  };

  return (
    <>
      <h2 className="type-heading text-page">Sign in</h2>
      <p className="mt-1.5 mb-5 max-w-[46ch] leading-normal">
        Playing is free without an account. Sign in to add songs, keep favorites and folders, and save AI keys.
      </p>
      <div className="max-w-[420px]">
        <button type="button" disabled={busy} onClick={() => void run(signInWithGoogle)} className="btn-second w-full">
          Continue with Google
        </button>
        <form onSubmit={submit} className="mt-6">
          <label className="block font-semibold">
            Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field mt-1.5 mb-3 w-full" />
          </label>
          <label className="block font-semibold">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field mt-1.5 mb-4 w-full"
            />
          </label>
          <button type="submit" disabled={busy} className="btn-second w-full">
            Sign in with email
          </button>
        </form>
        <div className="mt-1.5 flex justify-between">
          <button type="button" disabled={busy} onClick={create} className="btn-quiet">
            Create an account
          </button>
          <button type="button" disabled={busy} onClick={reset} className="btn-quiet">
            Reset password
          </button>
        </div>
        {notice && (
          <p role={notice.bad ? 'alert' : 'status'} className={`mt-2 p-3.5 font-semibold ${notice.bad ? 'bg-pink' : 'bg-white'}`}>
            {notice.text}
          </p>
        )}
      </div>
    </>
  );
}
