import { lazy, Suspense } from 'react';
import { MachineDialog } from './components/MachineDialog';
import { CanvasStage } from './components/CanvasStage';
import { FontPicker } from './components/FontPicker';
import { ExportModal } from './export/ExportModal';
import { RightPanel } from './panels/RightPanel';
import { SaveWarning } from './components/SaveWarning';
import { SetAsideBar } from './components/SetAsideBar';
import { TuneDialog } from './components/TuneDialog';
import { Toast } from './components/Toast';
import { Toolbar } from './components/Toolbar';
import { useEditor } from './state/store';
import { TopBar } from './components/TopBar';
import { usePictureDrop } from './wizard/dropIn';

// The picture wizard loads when first opened, so the main bundle stays small.
const PictureWizard = lazy(() => import('./wizard/PictureWizard'));

export function App() {
  usePictureDrop();
  const picture = useEditor((s) => s.modal === 'picture');
  return (
    <>
      <TopBar />
      <SaveWarning />
      <SetAsideBar />
      <div className="app">
        <Toolbar />
        <CanvasStage />
        <RightPanel />
      </div>
      <ExportModal />
      <FontPicker />
      <MachineDialog />
      <TuneDialog />
      {picture && (
        <Suspense fallback={null}>
          <PictureWizard />
        </Suspense>
      )}
      <Toast />
    </>
  );
}
