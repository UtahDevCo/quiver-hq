import { useEffect, useRef } from 'react';
import { signOutUser } from '@/firebase.ts';
import { TUNINGS, tuningLabel } from '@/lib/music-text.ts';
import { backFromAccount, navigate } from '@/lib/router.ts';
import { useStored } from '@/lib/storage.ts';
import { useSession } from '@/state/session.tsx';
import { FRETBOARD_LABELS_KEY, FRETBOARD_LOW_ON_TOP_KEY, type FretboardLabels } from '@/studio/fretboard-strip.tsx';
import { HeaderBar } from '@/ui/header-bar.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { AiKeys } from './account/ai-keys.tsx';
import { SignIn } from './account/sign-in.tsx';

export function AccountScreen({ returnTo }: { returnTo: string }) {
  const { signedIn, email } = useSession();
  const arrivedSignedOut = useRef(!signedIn);
  useEffect(() => {
    if (signedIn && arrivedSignedOut.current && returnTo !== '/') navigate(returnTo, { replace: true });
    arrivedSignedOut.current = !signedIn;
  }, [signedIn, returnTo]);
  const back = backFromAccount(returnTo, signedIn);
  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={{ href: back, label: back === '/' ? 'Songs' : 'Back' }} title="Account" />
      <ProgressStrip />
      <div className="flex flex-1 max-lg:flex-col">
        <section className="w-[38%] shrink-0 bg-blue px-8 pt-8 pb-12 max-lg:w-full max-sm:px-[18px]">
          {signedIn ? (
            <>
              <h2 className="type-heading text-page">Signed in</h2>
              <p className="mt-1 mb-4 break-words">{email ?? 'On this computer'}</p>
              {email && (
                <button type="button" onClick={() => void signOutUser()} className="btn-second">
                  Sign out
                </button>
              )}
            </>
          ) : (
            <SignIn />
          )}
          <MyGuitar />
        </section>
        <AiKeys />
      </div>
    </div>
  );
}

function MyGuitar() {
  const { tuning, setTuning } = useSession();
  const [labels, setLabels] = useStored<FretboardLabels>(FRETBOARD_LABELS_KEY, 'frets');
  const [lowOnTop, setLowOnTop] = useStored(FRETBOARD_LOW_ON_TOP_KEY, false);
  const tunings = TUNINGS.some((t) => t.id === tuning.id) ? TUNINGS : [tuning, ...TUNINGS];
  const field = 'field mt-1.5 mb-3.5 block w-full max-w-[420px] font-bold';
  return (
    <section className="mt-12">
      <h2 className="type-heading text-[28px]">My guitar</h2>
      <p className="mt-1.5 mb-4 max-w-[52ch] leading-normal">Every song adjusts to this.</p>
      <label className="block font-semibold">
        Tuning
        <select value={tuning.id} onChange={(e) => setTuning(tunings.find((t) => t.id === e.target.value)!)} className={field}>
          {tunings.map((t) => (
            <option key={t.id} value={t.id}>
              {tuningLabel(t)}
            </option>
          ))}
        </select>
      </label>
      <label className="block font-semibold">
        Fretboard view
        <select value={lowOnTop ? 'top' : 'bottom'} onChange={(e) => setLowOnTop(e.target.value === 'top')} className={field}>
          <option value="bottom">Low string at the bottom</option>
          <option value="top">Low string at the top</option>
        </select>
      </label>
      <label className="block font-semibold">
        Fretboard labels
        <select value={labels} onChange={(e) => setLabels(e.target.value as FretboardLabels)} className={field}>
          <option value="frets">Fret numbers</option>
          <option value="fingers">Fingers 1 to 4</option>
          <option value="intervals">Intervals</option>
        </select>
      </label>
    </section>
  );
}
