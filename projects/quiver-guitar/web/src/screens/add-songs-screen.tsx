import { HeaderBar } from '@/ui/header-bar.tsx';
import { ProgressStrip } from '@/ui/progress-strip.tsx';
import { ChooseFile } from './add/choose-file.tsx';
import { ImportProgress } from './add/import-progress.tsx';
import { ReviewSongs } from './add/review-songs.tsx';
import { useImport } from './add/use-import.ts';

export function AddSongsScreen() {
  const flow = useImport();
  const { step } = flow;
  return (
    <div className="flex min-h-dvh flex-col">
      <HeaderBar back={{ href: '/', label: 'Songs' }} title="Add songs" />
      {step.name !== 'importing' && <ProgressStrip />}
      {(step.name === 'choose' || step.name === 'reading') && <ChooseFile flow={flow} />}
      {step.name === 'review' && <ReviewSongs flow={flow} book={step.book} />}
      {step.name === 'importing' && <ImportProgress songs={step.songs} transcribe={step.transcribe} />}
    </div>
  );
}
