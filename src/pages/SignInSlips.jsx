// Sign-in slips for the accounts a class-list import created (QA-23): each new student or teacher gets a random
// temporary password, shown to HR once. HR prints the slips and hands them out (for example with the class QR codes);
// each person chooses their own password at the first sign-in.
import { useEffect, useState } from 'react';

const appAddress = () => { try { return localStorage.getItem('evalu-qr-base') || window.location.origin; } catch { return window.location.origin; } };

function SlipSheet({ list, onClose }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const address = appAddress();
  return (
    <div className="qr-overlay" role="dialog" aria-modal="true" aria-label="Sign-in slips">
      <div className="qr-bar no-print">
        <b>Sign-in slips ({list.length})</b>
        <span className="muted">Cut along the lines and give each person their own slip. Keep them private.</span>
        <button onClick={() => window.print()}>Print</button>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <div className="slip-grid">
        {list.map((p) => (
          <div key={p.username} className="slip">
            <div className="slip-head"><img src="/ub-logo.png" alt="" className="slip-logo" /> <b>Your evalU sign-in</b></div>
            <div className="slip-name">{p.name}</div>
            {p.classes?.length > 0 && <div className="slip-classes">{p.classes.slice(0, 4).join(' · ')}{p.classes.length > 4 ? ` · +${p.classes.length - 4} more` : ''}</div>}
            <dl>
              <dt>Open</dt><dd>{address}</dd>
              <dt>Sign in with</dt><dd>{p.email || p.username}</dd>
              <dt>Temporary password</dt><dd className="slip-pw">{p.tempPassword}</dd>
            </dl>
            <div className="slip-foot">You will choose your own password the first time you sign in. Do not share this slip.</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shown after an import: how many accounts were made, a button to print their slips, and the list itself. */
export function SignInSlips({ list }) {
  const [open, setOpen] = useState(false);
  if (!list?.length) return null;
  return (
    <div className="slips-box">
      <b>{list.length} new account{list.length > 1 ? 's' : ''} got a temporary password.</b> Print the sign-in slips now and hand them out: these passwords are shown only on this page. You can look one up again later under People &amp; sign-in.
      <div className="row"><button onClick={() => setOpen(true)}>Print sign-in slips</button></div>
      <details className="source"><summary>Show the list</summary>
        <div className="table-scroll"><table><thead><tr><th>Name</th><th>Sign in with</th><th>Temporary password</th></tr></thead>
          <tbody>{list.map((p) => <tr key={p.username}><td>{p.name}</td><td>{p.email || p.username}</td><td><code>{p.tempPassword}</code></td></tr>)}</tbody></table></div>
      </details>
      {open && <SlipSheet list={list} onClose={() => setOpen(false)} />}
    </div>
  );
}
