import { MachineDialog } from './components/MachineDialog';
import { CanvasStage } from './components/CanvasStage';
import { FontPicker } from './components/FontPicker';
import { ExportModal } from './export/ExportModal';
import { RightPanel } from './panels/RightPanel';
import { SaveWarning } from './components/SaveWarning';
import { TuneDialog } from './components/TuneDialog';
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
      <ExportModal />
      <FontPicker />
      <MachineDialog />
      <TuneDialog />
      <Toast />
    </>
  );
}
