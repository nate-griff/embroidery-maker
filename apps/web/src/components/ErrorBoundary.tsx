import { Component, type ErrorInfo, type ReactNode } from 'react';
import { setAsideStoredDesign } from '../persist/recover';
import { strings } from '../strings';

interface Props {
  children: ReactNode;
  /** Set the stored design aside and reload (the default). Tests pass their own. */
  onStartNew?: () => Promise<void>;
}

async function setAsideAndReload(): Promise<void> {
  await setAsideStoredDesign();
  window.location.reload();
}

/** The last line of defence: a render error shows a plain message instead of a white screen. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash" role="alert">
        <p>{strings.crash.message}</p>
        <button
          className="tb primary"
          onClick={() => void (this.props.onStartNew ?? setAsideAndReload)()}
        >
          {strings.crash.startNew}
        </button>
      </div>
    );
  }
}
