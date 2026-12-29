// Custom fields: admins create their own fields without coding.
// Each field has an `entity` ('product' for now), so Leads, Purchases and
// Expenses can use the same code later.

const FIELD_TYPES = {
  text: 'Text', textarea: 'Long text', number: 'Number', money: 'Money (₹)', date: 'Date',
  select: 'Dropdown (pick one)', multi: 'Dropdown (pick many)', bool: 'Yes / No', url: 'Link', file: 'File or photo'
};
const MAX_FILES = 3;
const MAX_FILE_KB = 300; // files are saved inside the record, so they must stay small

const fieldsOf = (customFields, entity, withHidden) => customFields
  .filter(f => f.entity === entity && (withHidden || !f.hidden))
  .sort((a, b) => (a.order || 0) - (b.order || 0));
const isBlank = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const sameText = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// Only web links are allowed. Returns '' when the text is not a safe link.
function safeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s);
    return ['http:', 'https:'].includes(u.protocol) && u.hostname.includes('.') ? u.href : '';
  } catch (e) { return ''; }
}

function fieldText(field, v) {
  if (isBlank(v)) return '';
  if (field.type === 'money') return fmtMoney(v);
  if (field.type === 'date') return fmtDate(fromIso(v));
  if (field.type === 'multi') return v.join(', ');
  if (field.type === 'bool') return v ? 'Yes' : 'No';
  if (field.type === 'file') return v.map(f => f.name).join(', ');
  return String(v);
}

// Returns a message when something is wrong, or '' when all values are fine.
function checkCustom(fields, values) {
  for (const f of fields) {
    const v = values[f.id];
    if (isBlank(v)) { if (f.required) return `${f.name} is required`; continue; }
    if (['number', 'money'].includes(f.type) && !Number.isFinite(Number(v))) return `${f.name} must be a number`;
    if (f.type === 'url' && !safeUrl(v)) return `${f.name} must be a web link, like https://example.com`;
  }
  return '';
}

// Photos are made smaller before saving; other files are only size-checked.
async function readSmallFile(file) {
  const asUrl = blob => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(blob); });
  if (/^image\/(png|jpe?g|webp)$/.test(file.type)) {
    const img = new Image();
    img.src = await asUrl(file);
    await img.decode();
    const k = Math.min(1, 1400 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return { name: file.name.replace(/\.\w+$/, '') + '.jpg', image: true, data: smallJpeg(c) };
  }
  if (/\.pdf$/i.test(file.name) && file.size > MAX_FILE_KB * 1024) { try { return await pdfAsPhotos(file); } catch (e) { console.warn(e); } }
  if (file.size > MAX_FILE_KB * 1024) throw new Error(`${file.name} is too big. The limit is ${MAX_FILE_KB} KB.`);
  return { name: file.name, image: false, data: await asUrl(file) };
}

function FieldInput({ field, value, onChange, onPicked, onDone, suggest }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const label = <span className="text-xs font-medium text-gray-500 mb-1 block">{field.name}{field.required ? ' *' : ''}</span>;
  const wrap = (el, wide) => <label className={'block ' + (wide ? 'md:col-span-2' : '')}>{label}{el}</label>;
  const txt = type => wrap(<><input type={type} step="any" value={value ?? ''} onChange={e => onChange(e.target.value)} onBlur={onDone ? e => onDone(e.target.value) : undefined} list={suggest?.length ? 'list-' + field.id : undefined} className={FIELD} />{suggest?.length > 0 && <datalist id={'list-' + field.id}>{suggest.map(s => <option key={s} value={s} />)}</datalist>}</>);
  switch (field.type) {
    case 'textarea': return wrap(<textarea rows={3} value={value || ''} onChange={e => onChange(e.target.value)} className={FIELD} />, true);
    case 'number': case 'money': return wrap(<input type="number" step="any" value={value ?? ''} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} className={FIELD} />);
    case 'date': return txt('date');
    case 'url': return wrap(<input value={value || ''} placeholder="https://" onChange={e => onChange(e.target.value)} className={FIELD} />);
    case 'select': return wrap(<select value={value || ''} onChange={e => onChange(e.target.value)} className={FIELD}><option value="">-- Select --</option>{field.options.map(o => <option key={o} value={o}>{o}</option>)}</select>);
    case 'multi': return <div>{label}<div className="flex flex-wrap gap-2">{field.options.map(o => { const on = (value || []).includes(o); return <button type="button" key={o} aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== o) : [...(value || []), o])} className={'px-3 py-2 rounded-lg text-xs font-medium border ' + (on ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-gray-200 text-gray-600')}>{o}</button>; })}</div></div>;
    case 'bool': return wrap(<select value={value === true ? 'y' : value === false ? 'n' : ''} onChange={e => onChange(e.target.value === '' ? '' : e.target.value === 'y')} className={FIELD}><option value="">-- Select --</option><option value="y">Yes</option><option value="n">No</option></select>);
    case 'file': {
      const files = value || []; const max = field.max || MAX_FILES;
      const add = async e => {
        const picked = [...e.target.files]; e.target.value = '';
        if (files.length + picked.length > max) return toast(`You can add up to ${max} files here`, 'error');
        setBusy(true);
        try { const done = []; for (const f of picked) done.push(...[].concat(await readSmallFile(f))); onChange([...files, ...done].slice(0, Math.max(max, files.length + done.length))); if (onPicked) onPicked(picked); }
        catch (err) { toast(err.message && /too big/.test(err.message) ? err.message : 'This file could not be read', 'error'); }
        setBusy(false);
      };
      return <div className="md:col-span-2">{label}<div className="flex flex-wrap items-center gap-2">
        {files.map((f, i) => <span key={i} className="flex items-center gap-2 border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-700">{f.image && <img src={f.data} alt="" className="w-8 h-8 object-cover rounded" />}{f.name}<button type="button" aria-label={'Remove ' + f.name} onClick={() => onChange(files.filter((_, n) => n !== i))} className="text-gray-400 hover:text-red-500"><i className="fa-solid fa-xmark"></i></button></span>)}
        <label className="cursor-pointer border border-gray-200 rounded-lg px-3 py-2 text-xs font-medium text-brand-500 hover:bg-gray-50">{busy ? 'Reading...' : 'Choose file'}<input type="file" multiple onChange={add} className="hidden" /></label>
        <span className="text-[11px] text-gray-500">Up to {max} files, {MAX_FILE_KB} KB each. Photos and large PDFs are made smaller.</span>
      </div></div>;
    }
    default: return txt('text');
  }
}

function FieldValue({ field, value }) {
  if (isBlank(value)) return <span className="text-gray-400">-</span>;
  if (field.type === 'url') { const u = safeUrl(value); return u ? <a href={u} target="_blank" rel="noopener noreferrer" className="text-brand-500 underline">Open</a> : String(value); }
  if (field.type === 'file') return <span className="flex flex-wrap gap-1.5">{value.map((f, i) => <a key={i} href={f.data} download={f.name} title={'Download ' + f.name}>{f.image ? <img src={f.data} alt={f.name} className="w-9 h-9 object-cover rounded border border-gray-200" /> : <span className="text-brand-500 underline text-xs">{f.name}</span>}</a>)}</span>;
  return fieldText(field, value);
}

// Create or edit one field. `rows` are the saved records, used to protect existing data.
function FieldEditor({ entity, field, rows, reserved, onClose, printable }) {
  const { customFields, setCustomFields, toast } = useApp();
  const [form, setForm] = useState(() => ({ name: '', type: 'text', required: false, inList: false, onPdf: false, ...field, optionText: (field?.options || []).join('\n') }));
  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const used = field ? rows.filter(r => !isBlank((r.custom || {})[field.id])) : [];
  const isList = ['select', 'multi'].includes(form.type);
  const save = () => {
    const name = form.name.trim();
    if (!name) return toast('Field name is required', 'error');
    if (reserved.some(r => sameText(r, name)) || customFields.some(f => f.entity === entity && f.id !== field?.id && sameText(f.name, name))) return toast(`A field called "${name}" already exists`, 'error');
    const options = [...new Set(form.optionText.split('\n').map(s => s.trim()).filter(Boolean))];
    if (isList && !options.length) return toast('Add at least one choice', 'error');
    if (isList && used.length) {
      const inUse = used.flatMap(r => [].concat(r.custom[field.id])).find(v => !options.includes(v));
      if (inUse) return toast(`"${inUse}" is used in saved records, so it cannot be removed`, 'error');
    }
    const clean = { name, type: form.type, options: isList ? options : [], required: form.required, inList: form.inList, onPdf: form.type !== 'file' && form.onPdf };
    if (field) setCustomFields(prev => prev.map(f => f.id === field.id ? { ...f, ...clean } : f));
    else setCustomFields(prev => [...prev, { ...clean, id: genId(), entity, hidden: false, order: Math.max(0, ...prev.filter(f => f.entity === entity).map(f => f.order || 0)) + 1 }]);
    toast(field ? 'Field updated' : `Field "${name}" added`);
    onClose();
  };
  const Check = (k, label, off) => <label className={'flex items-center gap-2 text-sm text-gray-700 ' + (off ? 'opacity-50' : '')}><input type="checkbox" disabled={off} checked={!off && !!form[k]} onChange={e => set(k, e.target.checked)} className="w-4 h-4" />{label}</label>;
  return <div data-field-editor className="border border-brand-200 bg-gray-50 rounded-xl p-4 space-y-4">
    <div className="text-sm font-semibold text-gray-800">{field ? 'Edit field' : 'New field'}</div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Field name *</span><input autoFocus value={form.name} onChange={e => set('name', e.target.value)} placeholder="Brand, Size, Colour..." className={FIELD} /></label>
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Field type</span><select value={form.type} disabled={used.length > 0} onChange={e => set('type', e.target.value)} className={FIELD + ' disabled:opacity-60'}>{Object.entries(FIELD_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{used.length > 0 && <span className="text-[11px] text-gray-500 mt-1 block">The type is locked because {used.length} record{used.length > 1 ? 's use' : ' uses'} this field.</span>}</label>
      {isList && <label className="block md:col-span-2"><span className="text-xs font-medium text-gray-500 mb-1 block">Choices (one on each line) *</span><textarea rows={4} value={form.optionText} onChange={e => set('optionText', e.target.value)} placeholder={'Small\nMedium\nLarge'} className={FIELD} /></label>}
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-2">{Check('required', 'Required')}{Check('inList', printable ? 'Show in list' : 'Show in list and Kanban')}{printable && Check('onPdf', 'Print on PI and invoice', form.type === 'file')}</div>
    <div className="flex gap-3"><button type="button" onClick={save} className="bg-brand-500 text-white px-5 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-600">Save field</button><button type="button" onClick={onClose} className="bg-gray-100 text-gray-600 px-5 py-2.5 rounded-xl text-sm font-medium">Close</button></div>
  </div>;
}

function FieldsManager({ entity, rows, fixed, reserved, printable, note }) {
  const { customFields, setCustomFields, toast } = useApp();
  const [editing, setEditing] = useState(null);
  const [drag, setDrag] = useState(null);
  const [asking, setAsking] = useState(null);
  const fields = fieldsOf(customFields, entity, true);
  const move = (id, to) => {
    const ids = fields.map(f => f.id); const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    setCustomFields(prev => prev.map(f => ids.includes(f.id) ? { ...f, order: ids.indexOf(f.id) + 1 } : f));
  };
  const count = f => rows.filter(r => !isBlank((r.custom || {})[f.id])).length;
  const hide = f => { setCustomFields(prev => prev.map(x => x.id === f.id ? { ...x, hidden: !x.hidden } : x)); toast(f.hidden ? `"${f.name}" is shown again` : `"${f.name}" is hidden. Its data is kept.`, 'info'); };
  const remove = f => { if (asking !== f.id) return setAsking(f.id); setAsking(null); setCustomFields(prev => prev.filter(x => x.id !== f.id)); toast(`"${f.name}" deleted`, 'info'); };
  const Icon = (label, icon, fn, off) => <button type="button" title={label} aria-label={label} disabled={off} onClick={fn} className="w-9 h-9 rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30"><i className={'fa-solid text-xs ' + icon}></i></button>;
  return <div className="space-y-4 max-w-4xl">
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      <div className="text-sm font-semibold text-gray-800 mb-1">Fixed fields</div>
      <p className="text-xs text-gray-500 mb-3">{note || 'Every record has these, so they cannot be removed.'}</p>
      <div className="flex flex-wrap gap-2">{fixed.map(f => <span key={f} className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 text-xs font-medium"><i className="fa-solid fa-lock mr-1.5 text-[10px]"></i>{f}</span>)}</div>
    </div>
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      <div className="flex items-center justify-between gap-3 mb-3"><div><div className="text-sm font-semibold text-gray-800">Your fields</div><p className="text-xs text-gray-500">Drag a field, or use the arrows, to change the order.</p></div>{!editing && <button onClick={() => setEditing('new')} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap"><i className="fa-solid fa-plus mr-1.5"></i>Add field</button>}</div>
      {editing === 'new' && <FieldEditor printable={printable} entity={entity} rows={rows} reserved={reserved} onClose={() => setEditing(null)} />}
      {!fields.length && !editing && <p className="text-sm text-gray-500 py-6 text-center">No fields of your own yet. Click "Add field" to create one, such as Brand or Size.</p>}
      <div className="divide-y divide-gray-100">{fields.map((f, i) => editing === f.id
        ? <div key={f.id} className="py-3"><FieldEditor printable={printable} entity={entity} field={f} rows={rows} reserved={reserved} onClose={() => setEditing(null)} /></div>
        : <div key={f.id} data-field={f.name} draggable onDragStart={e => { e.dataTransfer.setData('text/plain', f.id); setDrag(f.id); }} onDragEnd={() => setDrag(null)} onDragOver={e => { if (drag) e.preventDefault(); }} onDrop={e => { e.preventDefault(); if (drag) move(drag, i); setDrag(null); }} className={'flex flex-wrap items-center gap-2 py-2.5 ' + (drag === f.id ? 'opacity-40' : '')}>
          <i className="fa-solid fa-grip-vertical text-gray-300 cursor-grab"></i>
          <div className="flex-1 min-w-[150px]"><div className={'text-sm font-medium ' + (f.hidden ? 'text-gray-400' : 'text-gray-800')}>{f.name}{f.required && ' *'}{f.hidden && ' (hidden)'}</div><div className="text-[11px] text-gray-500">{[FIELD_TYPES[f.type], f.inList && 'in list', f.onPdf && 'on PI and invoice'].filter(Boolean).join(' · ')}</div></div>
          {asking === f.id ? <span className="flex items-center gap-2 text-xs"><button onClick={() => remove(f)} className="text-red-600 font-medium px-2 py-2">Delete this field</button><button onClick={() => setAsking(null)} className="text-gray-500 px-2 py-2">Keep</button></span> : <span className="flex">
            {Icon('Move up', 'fa-arrow-up', () => move(f.id, i - 1), i === 0)}{Icon('Move down', 'fa-arrow-down', () => move(f.id, i + 1), i === fields.length - 1)}
            {Icon('Edit field', 'fa-pen', () => setEditing(f.id))}{Icon(f.hidden ? 'Show field' : 'Hide field', f.hidden ? 'fa-eye' : 'fa-eye-slash', () => hide(f))}
            {count(f) === 0 && Icon('Delete field', 'fa-trash-can', () => remove(f))}
          </span>}
        </div>)}</div>
    </div>
  </div>;
}
