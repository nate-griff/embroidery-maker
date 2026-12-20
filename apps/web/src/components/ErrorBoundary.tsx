import { Component, type ErrorInfo, type ReactNode } from 'react';
import { download } from '../doc/download';
import { discardStoredDesign, setAsideStoredDesign } from '../persist/recover';
import { strings } from '../strings';

interface Props {
  children: ReactNode;
  /** Set the stored design aside; resolves to the copies it couldn't keep. Tests pass their own. */
  setAside?: () => Promise<string[]>;
  /** Empty the stored design without keeping it (after "Save a copy" was offered). */
  discard?: () => Promise<void>;
  reload?: () => void;
}

interface State {
  failed: boolean;
  /** The copies of the design this browser had no room to keep (#98), once Start was tapped. */
  unkept: string[] | null;
}

/** The last line of defence: a render error shows a plain message instead of a white screen. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, unkept: null };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  private reload = () => (this.props.reload ?? (() => window.location.reload()))();

  private startNew = async () => {
    const unkept = await (this.props.setAside ?? setAsideStoredDesign)();
    // starting fresh would lose a copy nowhere could keep: offer it as a file first
    if (unkept.length) this.setState({ unkept });
    else this.reload();
  };

  private startAnyway = async () => {
    await (this.props.discard ?? discardStoredDesign)();
    this.reload();
  };

  private saveCopies = () => {
    (this.state.unkept ?? []).forEach((text, i) =>
      download(new Blob([text], { type: 'application/json' }), strings.crash.copyFile(i + 1)),
    );
  };

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.state.unkept) {
      return (
        <div className="crash" role="alert">
          <p>{strings.crash.notKept}</p>
          <button className="tb primary" onClick={this.saveCopies}>
            {strings.crash.saveCopy}
          </button>{' '}
          <button className="tb" onClick={() => void this.startAnyway()}>
            {strings.crash.startAnyway}
          </button>
        </div>
      );
    }
    return (
      <div className="crash" role="alert">
        <p>{strings.crash.message}</p>
        <button className="tb primary" onClick={() => void this.startNew()}>
          {strings.crash.startNew}
        </button>
      </div>
    );
  }
}
