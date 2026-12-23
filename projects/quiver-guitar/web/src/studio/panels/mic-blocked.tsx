import { Message } from '@/ui/message.tsx';

export function MicBlocked({ onRetry }: { onRetry: () => void }) {
  return (
    <Message title="Your microphone is blocked" action="Try again" onAction={onRetry}>
      Allow it in your browser’s site settings, then try again. You can still tune by ear with the reference notes.
    </Message>
  );
}
