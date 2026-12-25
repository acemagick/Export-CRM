// Sign in, forgotten password, and joining with an invitation link.
// There is no open sign up: the database accepts only the owner and invited people.

const LOGIN_FIELD = 'w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white text-sm';
const LOGIN_BTN = 'w-full bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-semibold py-3 rounded-xl text-sm';
const MIN_PASSWORD = 8;
let recoveryLink = /type=recovery/.test(window.location.hash);
const pageUrl = () => window.location.origin + window.location.pathname;

function LoginFrame({ title, sub, children }) {
  return <div className="login-bg fixed inset-0 z-[200] flex items-center justify-center overflow-y-auto"><div className="w-full max-w-sm p-8">
    <div className="flex items-center gap-3 mb-8"><img src={LOGO_DATA_URI} alt="Acemagick" style={{ height: '34px', width: 'auto' }} /><span className="text-white text-2xl font-bold">Export CRM</span></div>
    <h2 className="text-2xl font-bold text-white mb-1">{title}</h2><p className="text-gray-300 text-sm mb-6">{sub}</p>{children}</div></div>;
}
const LoginInput = ({ label, ...p }) => <label className="block mb-4"><span className="text-xs text-gray-300 mb-1 block">{label}</span><input {...p} className={LOGIN_FIELD} /></label>;
const plainError = m => /invalid login credentials/i.test(m) ? 'Wrong email or password.' : /not confirmed/i.test(m) ? 'This login is not confirmed yet. Ask your Admin.' : /fetch|network/i.test(m) ? 'No internet connection.' : /database error saving new user/i.test(m) ? 'This invitation is not valid. Ask your Admin for a new link.' : /already registered/i.test(m) ? 'This email already has a login. Sign in instead.' : m;

function Login() {
  const { setLoggedIn, setCurrentUser } = useApp();
  const token = useState(() => new URLSearchParams(window.location.search).get('token') || '')[0];
  const [mode, setMode] = useState(recoveryLink ? 'newpass' : token ? 'invite' : 'login');
  const [f, setF] = useState({ email: '', pass: '', pass2: '', name: '' });
  const [invite, setInvite] = useState(null);
  const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false);
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }));
  const go = m => { setMode(m); setErr(''); setInfo(''); };
  useEffect(() => {
    if (!token) return;
    supabase.rpc('get_invitation_by_token', { p_token: token }).then(({ data, error }) => {
      const i = data && data[0];
      if (error || !i) { setMode('login'); setErr('This invitation link is not valid. Ask your Admin for a new one.'); }
      else if (i.status !== 'pending' || new Date(i.expires_at) < new Date()) { setMode('login'); setErr(i.status === 'accepted' ? 'This invitation is already used. Sign in below.' : 'This invitation has ended. Ask your Admin for a new one.'); }
      else { setInvite(i); setF(p => ({ ...p, email: i.email || '' })); }
    });
  }, [token]);
  const enter = async user => {
    const ok = await loadProfileIntoSession(user.id, setCurrentUser, setLoggedIn);
    if (ok === true) { clearLocalCache(); recoveryLink = false; window.location.replace(pageUrl()); return; }
    setErr('This login has no access to this CRM. Ask your Admin.');
    if (ok !== 'removed') await supabase.auth.signOut();
  };
  const passwordOk = () => { if (f.pass.length < MIN_PASSWORD) { setErr(`Use at least ${MIN_PASSWORD} characters for the password.`); return false; } if (f.pass !== f.pass2) { setErr('The two passwords are not the same.'); return false; } return true; };
  const submit = async e => {
    e.preventDefault(); setErr(''); setInfo('');
    if (['invite', 'newpass'].includes(mode) && !passwordOk()) return;
    setBusy(true);
    try {
      const email = f.email.trim().toLowerCase();
      if (mode === 'login') { const { data, error } = await supabase.auth.signInWithPassword({ email, password: f.pass }); if (error) setErr(plainError(error.message)); else await enter(data.user); }
      if (mode === 'forgot') { const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: pageUrl() }); if (error) setErr(plainError(error.message)); else setInfo('If this email has a login, a link to set a new password has been sent.'); }
      if (mode === 'newpass') { const { data, error } = await supabase.auth.updateUser({ password: f.pass }); if (error) setErr(plainError(error.message)); else await enter(data.user); }
      if (mode === 'invite') {
        const { data, error } = await supabase.auth.signUp({ email, password: f.pass, options: { emailRedirectTo: pageUrl(), data: { full_name: f.name.trim(), invite_token: token } } });
        if (error) setErr(plainError(error.message)); else if (data.session) await enter(data.user); else { go('login'); setInfo('Your login is made. Open the confirmation email, then sign in here.'); }
      }
    } catch (x) { setErr(plainError(x.message || 'Something went wrong')); }
    setBusy(false);
  };
  const note = <>{err && <p role="alert" className="text-red-300 text-sm mb-4">{err}</p>}{info && <p className="text-green-300 text-sm mb-4">{info}</p>}</>;
  const button = t => <button type="submit" disabled={busy} className={LOGIN_BTN}>{busy ? 'Please wait...' : t}</button>;
  const link = (t, fn) => <button type="button" onClick={fn} className="text-sm text-gray-300 hover:text-white underline mt-4 mr-5">{t}</button>;
  const email = extra => <LoginInput label="Email" type="email" autoComplete="username" required value={f.email} onChange={set('email')} {...extra} />;
  const twice = <><LoginInput label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" autoComplete="new-password" required value={f.pass} onChange={set('pass')} /><LoginInput label="Password again" type="password" autoComplete="new-password" required value={f.pass2} onChange={set('pass2')} /></>;
  if (mode === 'invite') return <LoginFrame title="Join the team" sub={invite ? 'Choose your name and password.' : 'Checking your invitation...'}>{invite && <form onSubmit={submit}><LoginInput label="Your name" required value={f.name} onChange={set('name')} />{email({ readOnly: !!invite.email })}{twice}{note}{button('Create my login')}</form>}{link('I already have a login', () => go('login'))}</LoginFrame>;
  if (mode === 'newpass') return <LoginFrame title="Set a new password" sub="Then you will be signed in."><form onSubmit={submit}>{twice}{note}{button('Save password')}</form></LoginFrame>;
  if (mode === 'forgot') return <LoginFrame title="Forgot password" sub="We will email you a link."><form onSubmit={submit}>{email()}{note}{button('Send link')}</form>{link('Back to sign in', () => go('login'))}</LoginFrame>;
  return <LoginFrame title="Sign in" sub="Use the email your Admin added."><form onSubmit={submit}>{email()}<LoginInput label="Password" type="password" autoComplete="current-password" required value={f.pass} onChange={set('pass')} />{note}{button('Sign in')}</form>{link('Forgot password?', () => go('forgot'))}{link('Open the demo', () => { window.location.href = pageUrl() + '?demo=1'; })}</LoginFrame>;
}
