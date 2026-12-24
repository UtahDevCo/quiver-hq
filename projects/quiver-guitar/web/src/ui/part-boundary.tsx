import { Component, type ReactNode } from 'react';
import { navigate } from '@/lib/router.ts';
import { Message } from './message.tsx';

/** Singalongs work offline. The rest of the app loads in parts, and a missing one lands here. */
export class PartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const offline = !navigator.onLine;
    return (
      <main className="max-w-xl p-6">
        <Message
          title={offline ? 'You’re offline' : 'This page didn’t load'}
          action={offline ? 'Open downloads' : 'Try again'}
          onAction={() => (offline ? navigate('/downloads') : window.location.reload())}
        >
          {offline ? 'This part needs a connection. Songs you’ve saved still work.' : 'Check your connection, then try again.'}
        </Message>
      </main>
    );
  }
}
