import { download } from '../doc/download';
import { restoreSetAside } from '../persist/autosave';
import { dismissSetAside, useSetAside } from '../persist/setAside';
import { strings } from '../strings';

/** Tells the person a stored design was kept aside at start-up, with a way to get it back (#126). */
export function SetAsideBar() {
  const notice = useSetAside((s) => s.notice);
  if (!notice) return null;
  const saveCopy = () =>
    download(new Blob([notice.text], { type: 'application/json' }), strings.setAside.copyFile);
  // #98: a copy no store could keep lives only in this notice, so it says so and also offers the file
  const unkept = notice.kept === false;
  const words = notice.readable
    ? unkept
      ? strings.setAside.notKept
      : strings.setAside.kept
    : unkept
      ? strings.setAside.unreadableNotKept
      : strings.setAside.unreadable;
  return (
    <div className="warnbar setaside" role="status" id="setAsideBar">
      <span>{words}</span>{' '}
      {notice.readable && (
        <button className="tb primary" id="restorePrevious" onClick={() => void restoreSetAside()}>
          {strings.setAside.restore}
        </button>
      )}
      {notice.readable && unkept && ' '}
      {(!notice.readable || unkept) && (
        <button className={'tb' + (notice.readable ? '' : ' primary')} onClick={saveCopy}>
          {strings.setAside.saveCopy}
        </button>
      )}{' '}
      <button className="tb" onClick={dismissSetAside}>
        {strings.setAside.dismiss}
      </button>
    </div>
  );
}
