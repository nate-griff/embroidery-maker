// Ported from legacy/Embroidery-Maker.html renderPanel (the "Your design" branch), dFabric change handler (the original MVP, GPL-3.0-or-later)
import { Rich } from '../components/controls';
import { inch } from '../components/format';
import { FABRIC_IDS, hoopById, hoopName, type FabricId } from '../doc/model';
import { MACHINES, hoopsFor } from '../data/machines';
import { machineOrDefault, useMachine } from '../state/machine';
import { useEditor } from '../state/store';
import { useTuning } from '../state/tuning';
import { strings } from '../strings';
import { fabricLabel } from '../tune/words';
import { CustomHoop } from './CustomHoop';

export function DesignPanel() {
  const hoop = useEditor((s) => s.doc.hoop);
  const fabric = useEditor((s) => s.doc.fabric);
  const tuning = useTuning((s) => s.tuning);
  const machine = useMachine((s) => s.machine) ?? machineOrDefault();
  const hoops = hoopsFor(machine, hoop);
  const setHoop = useEditor((s) => s.setHoop);
  const setFabric = useEditor((s) => s.setFabric);
  return (
    <>
      <h3>{strings.design.title}</h3>
      <p className="tip">
        <Rich text={strings.design.tip} />
      </p>
      <h4>{strings.design.hoop}</h4>
      <div className="machinerow">
        <span>{strings.machine.row(strings.machines[machine].label)}</span>
        <button
          type="button"
          className="btn plain"
          id="changeMachine"
          onClick={() => useEditor.getState().openModal('machine')}
        >
          {strings.machine.change}
        </button>
      </div>
      {hoops.map(hoopById).map((x) => (
        <button
          key={x.id}
          className={'opt hoopbtn' + (x.id === hoop ? ' on' : '')}
          data-hoop={x.id}
          onClick={() => setHoop(x.id)}
        >
          <b>{hoopName(x.id)}</b>
          <span>{strings.design.hoopUnit(inch(x.w), inch(x.h))}</span>
        </button>
      ))}
      {MACHINES[machine].custom && <CustomHoop />}
      <p className="tip small">{strings.design.hoopTip}</p>
      <h4>{strings.design.fabric}</h4>
      <select id="dFabric" value={fabric} onChange={(e) => setFabric(e.target.value as FabricId)}>
        {FABRIC_IDS.map((k) => (
          <option key={k} value={k}>
            {fabricLabel(k, tuning)}
          </option>
        ))}
      </select>
      <p className="tip small">{strings.design.fabricTip}</p>
      {/* Fine-tuning a fabric arrives with the sewing-test stage; shown, not clickable, until then. */}
      <button className="bigbtn" disabled>
        {strings.design.tune}
      </button>
      <p className="tip small">{strings.design.tuneTip}</p>
      <h4>{strings.design.done}</h4>
      <p className="tip small">
        <Rich text={strings.design.doneTip} />
      </p>
    </>
  );
}
