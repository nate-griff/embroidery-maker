// The machine picker (Stage 8b, spec section 5): shown on a first run and from "Change" in the hoop section.
import { useEffect } from 'react';
import { MACHINE_IDS } from '../data/machines';
import { chooseMachine, useMachine } from '../state/machine';
import { useEditor } from '../state/store';
import { strings } from '../strings';

export function MachineDialog() {
  const machine = useMachine((s) => s.machine);
  const asked = useEditor((s) => s.modal === 'machine');
  const open = machine === null || asked;

  // The first run can't be left without a machine: closing it picks Bernina (R4).
  const dismiss = () => {
    if (useMachine.getState().machine === null) chooseMachine('bernina');
    useEditor.getState().closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="modal"
      id="machineModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="machineTitle"
    >
      <div className="mcard machinecard">
        <div className="mhead">
          <h2 id="machineTitle">{strings.machine.title}</h2>
          <button type="button" className="x" aria-label={strings.exp.close} onClick={dismiss}>
            ✕
          </button>
        </div>
        <p className="tip">{strings.machine.tip}</p>
        {MACHINE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className={'opt machinebtn' + (id === machine ? ' on' : '')}
            data-machine={id}
            onClick={() => {
              chooseMachine(id);
              useEditor.getState().closeModal();
            }}
          >
            <b>{strings.machines[id].label}</b>
            <span>{strings.machines[id].saves}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
