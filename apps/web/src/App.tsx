import { CanvasStage } from './components/CanvasStage';
import { RightPanel } from './components/RightPanel';
import { Toast } from './components/Toast';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';

export function App() {
  return (
    <>
      <TopBar />
      <div className="app">
        <Toolbar />
        <CanvasStage />
        <RightPanel />
      </div>
      <Toast />
    </>
  );
}
