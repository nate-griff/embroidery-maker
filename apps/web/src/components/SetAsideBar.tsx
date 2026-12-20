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
  return (
    <div className="warnbar setaside" role="status" id="setAsideBar">
      <span>{notice.readable ? strings.setAside.kept : strings.setAside.unreadable}</span>{' '}
      {notice.readable ? (
        <button className="tb primary" id="restorePrevious" onClick={() => void restoreSetAside()}>
          {strings.setAside.restore}
        </button>
      ) : (
        <button className="tb primary" onClick={saveCopy}>
          {strings.setAside.saveCopy}
        </button>
      )}{' '}
      <button className="tb" onClick={dismissSetAside}>
        {strings.setAside.dismiss}
      </button>
    </div>
  );
}
