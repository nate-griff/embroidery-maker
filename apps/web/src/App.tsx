import { CanvasStage } from './components/CanvasStage';
import { RightPanel } from './panels/RightPanel';
import { SaveWarning } from './components/SaveWarning';
import { Toast } from './components/Toast';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';

export function App() {
  return (
    <>
      <TopBar />
      <SaveWarning />
      <div className="app">
        <Toolbar />
        <CanvasStage />
        <RightPanel />
      </div>
      <Toast />
    </>
  );
}
