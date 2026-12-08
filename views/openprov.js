/* OpenProv admin UI. Vanilla JS over the same action API as fwconsole/GraphQL
 * (ajax.php?module=openprov&command=api&action=<name>, JSON body). */
(function () {
	'use strict';
	const app = document.getElementById('openprov-app');
	if (!app) return;
	const main = document.getElementById('op-main');
	const flash = document.getElementById('op-flash');

	// ---- helpers -------------------------------------------------------------
	const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const $ = (sel, root = main) => root.querySelector(sel);
	const $$ = (sel, root = main) => Array.from(root.querySelectorAll(sel));
	const ago = (ts) => {
		if (!ts) return 'never';
		const s = Math.floor(Date.now() / 1000) - ts;
		if (s < 60) return s + 's ago';
		if (s < 3600) return Math.floor(s / 60) + 'm ago';
		if (s < 86400) return Math.floor(s / 3600) + 'h ago';
		return new Date(ts * 1000).toLocaleString();
	};

	/** Send a file in 1 MB pieces (PHP's upload limits don't matter); returns the upload id. */
	async function uploadFile(file) {
		const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
		const CHUNK = 1024 * 1024;
		for (let off = 0; off < file.size || off === 0; off += CHUNK) {
			const res = await fetch(`ajax.php?module=openprov&command=api&action=upload.chunk&id=${id}&offset=${off}`, {
				method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(off, off + CHUNK),
			});
			const body = await res.json().catch(() => ({ status: false, message: 'Unexpected response (' + res.status + ')' }));
			if (!body.status) throw new Error(body.message || 'Upload failed');
			if (file.size > CHUNK) say(`Uploading ${file.name}: ${Math.min(100, Math.round(((off + CHUNK) / file.size) * 100))}%`, 'info');
			if (file.size === 0) break;
		}
		return id;
	}

	async function api(action, args = {}, form = null) {
		const url = 'ajax.php?module=openprov&command=api&action=' + encodeURIComponent(action);
		const opts = { method: 'POST', credentials: 'same-origin' };
		if (form) {
			opts.body = form;
		} else {
			opts.body = JSON.stringify(args);
			opts.headers = { 'Content-Type': 'application/json' };
		}
		const res = await fetch(url, opts);
		let body;
		try {
			body = await res.json();
		} catch (e) {
			throw new Error('Unexpected response (' + res.status + ')');
		}
		if (!body.status) throw new Error(body.message || 'Request failed');
		return body.data;
	}

	function say(msg, kind = 'success') {
		flash.innerHTML = `<div class="alert alert-${kind} alert-dismissible">${esc(msg)}<button type="button" class="close" data-dismiss="alert">&times;</button></div>`;
		if (kind === 'success') setTimeout(() => { flash.innerHTML = ''; }, 5000);
	}
	const fail = (e) => say(e.message || String(e), 'danger');

	async function guard(btn, fn) {
		if (btn) btn.disabled = true;
		try {
			return await fn();
		} catch (e) {
			fail(e);
		} finally {
			if (btn) btn.disabled = false;
		}
	}

	// Shared lookups, loaded once, in one request (each request is a whole
	// FreePBX bootstrap). info starts with what the page was rendered with.
	const cache = { info: { bootstrap_url: app.dataset.bootstrapUrl || '' } };
	let pending = null;
	async function lookups() {
		if (!cache.models) {
			pending ??= api('lookups').then((l) => { Object.assign(cache, l); return cache; }).finally(() => { pending = null; });
			await pending;
		}
		return cache;
	}
	const refreshLookups = () => { delete cache.models; return lookups(); };

	// ---- tabs ----------------------------------------------------------------
	const tabs = { devices, templates, features, assets, discover, events, dashboard, settings };
	function selectTab(name) {
		$$('[data-tab]', app).forEach((n) => n.classList.toggle('active', n.dataset.tab === name));
	}
	// A tab that takes more than a moment says so, instead of leaving the
	// last tab's content up until the new one arrives.
	let shown = 0;
	function openTab(name) {
		selectTab(name);
		flash.innerHTML = '';
		const n = ++shown;
		const spin = setTimeout(() => { if (n === shown) main.innerHTML = '<div class="op-loading text-muted">Loading…</div>'; }, 150);
		return tabs[name]().catch(fail).finally(() => clearTimeout(spin));
	}
	app.addEventListener('click', (e) => {
		const a = e.target.closest('[data-tab]');
		if (!a) return;
		e.preventDefault();
		openTab(a.dataset.tab);
	});

	// ---- Phones ----------------------------------------------------------------
	async function devices() {
		const [list] = await Promise.all([api('devices.list'), lookups()]);
		const rows = list.map((d) => {
			const exts = d.lines.map((l) => esc(l.extension)).join(', ');
			const SYNC = { current: ['success', 'up to date'], pending: ['info', 'update sent'], stale: ['warning', 'needs update'], never: ['warning', 'never fetched'], error: ['danger', 'config error'] };
			const [cls, txt] = SYNC[d.sync] || ['secondary', d.sync || ''];
			const state = !d.enabled ? '<span class="badge badge-secondary">disabled</span>' : `<span class="badge badge-${cls}">${txt}</span>`;
			return `<tr>
				<td><a href="#" data-edit-device="${d.id}">${esc(d.name || d.mac_pretty)}</a></td>
				<td><code>${esc(d.mac_pretty)}</code></td><td>${esc(d.model)}</td><td>${esc(d.template || '—')}</td>
				<td>${exts || '—'}</td><td>${esc(d.last_fw || '')}</td><td>${ago(d.last_seen)} ${esc(d.last_ip)}</td><td>${state}</td>
				<td class="text-nowrap"><button class="btn btn-sm btn-default" data-resync="${d.id}">Update phone</button></td></tr>`;
		}).join('');
		main.innerHTML = `
			<div class="op-toolbar">
				<button class="btn btn-primary" id="op-add-device">Add phone</button>
				<button class="btn btn-default" id="op-resync-all">Update all phones</button>
				<button class="btn btn-default" id="op-export">Export CSV</button>
				<label class="btn btn-default mb-0">Import CSV <input type="file" id="op-import" accept=".csv,text/csv" hidden></label>
			</div>
			<table class="table table-bordered table-striped table-sm op-table">
				<thead><tr><th>Name</th><th>MAC</th><th>Model</th><th>Template</th><th>Extensions</th><th>Firmware</th><th>Last fetch</th><th></th><th></th></tr></thead>
				<tbody>${rows || '<tr><td colspan="9" class="text-muted">No phones yet. Add one, or adopt one from the Discover tab.</td></tr>'}</tbody>
			</table>
			<p class="text-muted small">Phones fetch from <code>${esc(cache.info?.bootstrap_url || '')}</code>. Saving a change updates affected phones automatically.</p>`;
		$('#op-add-device').onclick = () => deviceEditor(null);
		$('#op-resync-all').onclick = (e) => guard(e.target, async () => report(await api('resync', { all: true })));
		$('#op-export').onclick = async () => {
			const csv = await api('export.csv');
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
			a.download = 'openprov-phones.csv';
			a.click();
		};
		$('#op-import').onchange = (e) => guard(null, async () => {
			const csv = await e.target.files[0].text();
			const r = await api('import.csv', { csv });
			say(`Imported ${r.imported.length} phone(s)` + (r.errors.length ? '; errors: ' + r.errors.map((x) => `row ${x.row}: ${x.error}`).join('; ') : ''), r.errors.length ? 'warning' : 'success');
			devices();
		});
		$$('[data-edit-device]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); deviceEditor(+a.dataset.editDevice); }));
		$$('[data-resync]').forEach((b) => (b.onclick = () => guard(b, async () => report(await api('resync', { devices: [+b.dataset.resync] })))));
	}

	function report(results) {
		const ok = results.filter((r) => r.ok).length;
		const msgs = results.filter((r) => !r.ok).map((r) => `${r.mac}: ${r.message}`);
		say(`${ok} of ${results.length} phone(s) told to update` + (msgs.length ? ' — ' + msgs.join('; ') : ''), msgs.length ? 'warning' : 'success');
	}

	// ---- shared editors ------------------------------------------------------
	/**
	 * Settings form. `inherited` = what this object gets from above (template
	 * chain for a phone, parent chain + defaults for a template). Each field is
	 * coloured: grey = inherited (shows the inherited value), blue = set here.
	 * `scope` is 'phone' or 'template'; `source` names where inherited values come from.
	 */
	function settingsForm(values, inherited, scope, source, sources = {}) {
		const groups = {};
		cache.schema.forEach((s) => (groups[s.group] = groups[s.group] || []).push(s));
		const field = (s) => {
			const v = values[s.id] ?? '';
			const inh = inherited ? inherited[s.id] : s.default;
			const shown = displayValue(s, inh);
			// Where the inherited value comes from: a template, OpenProv's default
			// (sent to the phone), or nowhere (the phone keeps its own value).
			const src = sources[s.id] ?? (shown !== '' ? 'default' : '');
			const blank = shown === '' || src === '';
			// Blank on a computed setting has its own meaning (PBX time zone, PBX
			// address, global password, no wallpaper…); only plain settings go unmanaged.
			const unmanaged = blank && !s.computed;
			const from = src === 'default' ? 'default' : `from ${src}`;
			const ph = unmanaged ? 'phone decides (not managed)' : (blank ? (s.blankLabel || 'not set') : shown);
			// In a dropdown the inherited entry sits beside the real choices, so name its source.
			const inhOpt = unmanaged ? 'Phone decides (not managed)' : (blank ? (s.blankLabel || 'Not set') + ' (inherited)' : `${shown} (${from})`);
			const tip = blank && s.computed ? (s.help || 'Not set: OpenProv works this value out (see the label).') : unmanaged ? 'Nothing set here or above: OpenProv sends nothing and the phone keeps its own value (factory default or whatever was set on the phone).' : `Inherited: ${shown} (${from})`;
			const name = `data-setting="${esc(s.id)}"`;
			let input;
			const opt = (val, label, sel) => `<option value="${esc(val)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
			if (s.type === 'select' || s.type === 'bool') {
				input = `<select class="form-control form-control-sm" ${name}>${opt('', inhOpt, v === '')}${selectOptions(s).map((o) => opt(o.value, o.label, String(v) === String(o.value))).join('')}</select>`;
			} else if (s.type.startsWith('asset:') || s.type === 'vpn' || s.type === 'phonebook') {
				input = `<select class="form-control form-control-sm" ${name}>${opt('', inhOpt, v === '')}${selectOptions(s).map((o) => opt(o.value, o.label, String(v) === String(o.value))).join('')}</select>`;
			} else if (s.type === 'ringtone') {
				input = `<div class="input-group input-group-sm"><select class="form-control form-control-sm" ${name}>${opt('', inhOpt, v === '')}${ringtoneOptionsHtml(String(v), false)}</select>
					<div class="input-group-append"><button class="btn btn-default op-play" type="button" title="Listen" data-play-for="${esc(s.id)}" data-inherited="${esc(inh ?? '')}">&#9654;</button></div></div>`;
			} else if (s.type === 'distinctive') {
				input = distinctiveEditor(s, String(v), String(inh ?? ''));
			} else if (s.type === 'number') {
				input = `<input class="form-control form-control-sm" type="number" ${s.min !== undefined ? `min="${s.min}"` : ''} ${s.max !== undefined ? `max="${s.max}"` : ''} ${name} value="${esc(v)}" placeholder="${esc(ph)}">`;
			} else if (s.type === 'textarea') {
				input = `<textarea class="form-control form-control-sm" rows="2" ${name} placeholder="${esc(ph)}">${esc(v)}</textarea>`;
			} else if (s.type === 'timezone') {
				input = `<input class="form-control form-control-sm" ${name} value="${esc(v)}" placeholder="${esc(shown !== '' ? ph : 'PBX time zone')}" list="op-tz">`;
			} else {
				input = `<input class="form-control form-control-sm" type="${s.type === 'password' ? 'password' : 'text'}" ${name} value="${esc(v)}" placeholder="${esc(ph)}" autocomplete="off">`;
			}
			return `<div class="form-group ${s.type === 'distinctive' ? 'col-md-12' : 'col-md-4'} op-field ${v !== '' ? 'op-set' : 'op-inh'}" title="${esc(tip)}">
				<label class="small mb-0" title="${esc(s.help || '')}">${esc(s.label)}${s.help ? ' <i class="fa fa-question-circle text-muted"></i>' : ''}
					<span class="badge op-badge">this ${scope}</span>
					<a href="#" class="op-reset" title="Remove this ${scope}'s value and inherit again">&times; reset</a></label>${input}</div>`;
		};
		const tz = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Toronto', 'America/Halifax', 'Europe/London', 'UTC'];
		const legend = `<div class="op-legend small">
			<span><span class="op-swatch op-swatch-set"></span> Set on this ${scope}</span>
			<span><span class="op-swatch op-swatch-inh"></span> Inherited from ${esc(source)}</span>
			<span class="text-muted">"(default)" = OpenProv's built-in value, sent to the phone. "Phone decides" = not managed: the phone keeps its own value. Clear a field or use &times; reset to inherit again.</span></div>`;
		return `<datalist id="op-tz">${tz.map((z) => `<option value="${z}">`).join('')}</datalist>` + legend +
			Object.entries(groups).map(([g, list]) => `<fieldset class="op-group"><legend>${esc(g)}</legend><div class="form-row">${list.map(field).join('')}</div></fieldset>`).join('');
	}

	/** Options of a select-like setting as [{value,label}]. */
	function selectOptions(s) {
		if (s.type === 'bool') return [{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }];
		if (s.type === 'select') return s.options;
		if (s.type === 'vpn') return [{ value: 'off', label: 'Off' }, { value: 'auto', label: "Auto (user's System Admin client)" }, ...cache.vpn.map((c) => ({ value: String(c.id), label: `Client ${c.id}: ${c.description}` }))];
		if (s.type === 'phonebook') return [{ value: 'off', label: 'Off' }, ...cache.phonebooks.map((g) => ({ value: String(g.id), label: g.name + (g.type === 'private' ? ` (private${g.owner ? ', ' + g.owner : ''})` : g.type === 'internal' ? ' (PBX users)' : '') }))];
		if (s.type === 'ringtone') return ringtoneChoices(false);
		if (s.type.startsWith('asset:')) return cache.assets.filter((a) => a.kind === s.type.slice(6)).map((a) => ({ value: String(a.id), label: a.name + (a.version ? ' (' + a.version + ')' : '') }));
		return [];
	}

	/** An inherited value as people read it (option label, masked password). */
	function displayValue(s, v) {
		if (v === undefined || v === null || v === '') return '';
		if (s.type === 'password') return '••••••';
		if (s.type === 'distinctive') return v === 'none' ? 'no rules' : parseDistinctive(v).map((r) => `${r.text} → ${ringtoneLabel(r.ref)}`).join(', ');
		if (s.type === 'ringtone') return ringtoneLabel(v);
		const o = selectOptions(s).find((x) => String(x.value) === String(v));
		return o ? o.label : String(v);
	}

	// ---- ringtones -------------------------------------------------------------
	const DEFAULT_BUILTINS = ['Ring1.wav', 'Ring2.wav', 'Ring3.wav', 'Ring4.wav', 'Ring5.wav', 'Ring6.wav', 'Ring7.wav', 'Ring8.wav', 'Silent.wav', 'Splash.wav'];
	/** Built-in names: every model fetched so far (in phone order), else the common T5x/T8x set. */
	function builtinNames() {
		const lists = Object.values(cache.builtin || {});
		if (!lists.length) return DEFAULT_BUILTINS;
		const seen = [];
		lists.forEach((l) => l.forEach((n) => { if (!seen.includes(n)) seen.push(n); }));
		return seen.sort((a, b) => (a.localeCompare(b, undefined, { numeric: true })));
	}
	/** [{value,label,group}] — uploaded values are "<id>" (ringtone setting) or "asset:<id>" (distinctive). */
	function ringtoneChoices(assetPrefix) {
		const up = (cache.assets || []).filter((a) => a.kind === 'ringtone').map((a) => ({ value: (assetPrefix ? 'asset:' : '') + a.id, label: a.name, group: 'Uploaded' }));
		const bi = builtinNames().map((n) => ({ value: 'Resource:' + n, label: n.replace(/\.wav$/i, ''), group: 'Built-in' }));
		return [...up, ...bi];
	}
	function ringtoneOptionsHtml(selected, assetPrefix) {
		const groups = {};
		ringtoneChoices(assetPrefix).forEach((c) => (groups[c.group] = groups[c.group] || []).push(c));
		return Object.entries(groups).map(([g, list]) => `<optgroup label="${g}">${list.map((c) => `<option value="${esc(c.value)}" ${String(selected) === c.value ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('');
	}
	function ringtoneLabel(ref) {
		ref = String(ref || '');
		if (ref.startsWith('Resource:')) return ref.slice(9).replace(/\.wav$/i, '') + ' (built-in)';
		const a = (cache.assets || []).find((x) => String(x.id) === ref.replace(/^asset:/, ''));
		return a ? a.name : ref;
	}
	const parseDistinctive = (v) => String(v || '').split('\n').map((l) => l.trim()).filter((l) => l && l !== 'none' && l.includes('='))
		.map((l) => { const i = l.indexOf('='); return { text: l.slice(0, i).trim(), ref: l.slice(i + 1).trim() }; });

	let audio = null;
	async function playRingtone(ref, model) {
		if (!ref) return say('Nothing to play: no ringtone selected.', 'warning');
		if (audio) audio.pause();
		const r = await api('ringtone.audio', { ref, model: model || undefined });
		audio = new Audio(`data:${r.mime};base64,${r.data}`);
		audio.play();
	}
	/** The current model for built-in playback (phone editor), else any cached model. */
	const currentModel = () => ($('#op-model') ? $('#op-model').value : undefined);

	function distinctiveRow(r) {
		return `<div class="op-dist-row form-inline mb-1">
			<input class="form-control form-control-sm mr-1" data-dist="text" value="${esc(r.text)}" placeholder="Alert-Info text, e.g. internal" maxlength="32" style="width:16em">
			<span class="mr-1">&rarr;</span>
			<select class="form-control form-control-sm mr-1" data-dist="ref">${ringtoneOptionsHtml(r.ref, true)}</select>
			<button class="btn btn-sm btn-default mr-1" type="button" data-dist-play title="Listen">&#9654;</button>
			<button class="btn btn-sm btn-link text-danger" type="button" data-dist-del title="Remove">&times;</button></div>`;
	}
	function distinctiveEditor(s, v, inh) {
		const own = v === 'none' ? [] : parseDistinctive(v);
		const inhText = inh ? (inh === 'none' ? 'no rules' : parseDistinctive(inh).map((r) => `${esc(r.text)} → ${esc(ringtoneLabel(r.ref))}`).join(' · ')) : '';
		return `<div class="op-dist" data-dist-for="${esc(s.id)}">
			<input type="hidden" data-setting="${esc(s.id)}" value="${esc(v)}">
			<div class="op-dist-inh small text-muted mb-1">${inhText ? 'Inherited: ' + inhText : 'Inherited: none (the phone keeps its own rules)'}</div>
			<div class="op-dist-rows">${own.map(distinctiveRow).join('')}</div>
			<button class="btn btn-sm btn-default" type="button" data-dist-add>+ Add rule</button>
			<button class="btn btn-sm btn-link" type="button" data-dist-none title="Override the inherited rules with none (clears them on the phone)">No rules here</button>
			<span class="small text-muted op-dist-state"></span></div>`;
	}
	function wireDistinctive() {
		$$('.op-dist').forEach((box) => {
			const hidden = box.querySelector('[data-setting]');
			const sync = () => {
				const rows = Array.from(box.querySelectorAll('.op-dist-row')).map((r) => ({ text: r.querySelector('[data-dist="text"]').value.trim(), ref: r.querySelector('[data-dist="ref"]').value }));
				const lines = rows.filter((r) => r.text).map((r) => `${r.text}=${r.ref}`);
				if (lines.length) hidden.value = lines.join('\n');
				else if (hidden.value !== 'none') hidden.value = '';
				box.querySelector('.op-dist-state').textContent = hidden.value === 'none' ? 'No rules on this level (clears inherited rules).' : '';
				hidden.dispatchEvent(new Event('change'));
			};
			const wireRow = (row) => {
				row.querySelectorAll('input, select').forEach((el) => el.addEventListener('input', () => { if (hidden.value === 'none') hidden.value = ''; sync(); }));
				row.querySelector('[data-dist-play]').onclick = () => guard(null, () => playRingtone(row.querySelector('[data-dist="ref"]').value, currentModel()));
				row.querySelector('[data-dist-del]').onclick = () => { row.remove(); sync(); };
			};
			box.querySelectorAll('.op-dist-row').forEach(wireRow);
			box.querySelector('[data-dist-add]').onclick = () => {
				if (box.querySelectorAll('.op-dist-row').length >= 10) return say('Yealink phones take at most 10 rules.', 'warning');
				box.querySelector('.op-dist-rows').insertAdjacentHTML('beforeend', distinctiveRow({ text: '', ref: 'Resource:Ring1.wav' }));
				wireRow(box.querySelector('.op-dist-rows').lastElementChild);
				box.querySelector('.op-dist-rows').lastElementChild.querySelector('input').focus();
			};
			box.querySelector('[data-dist-none]').onclick = () => { box.querySelector('.op-dist-rows').innerHTML = ''; hidden.value = 'none'; sync(); };
			box._reset = () => { box.querySelector('.op-dist-rows').innerHTML = ''; hidden.value = ''; sync(); };
			sync();
		});
		$$('[data-play-for]').forEach((b) => (b.onclick = () => guard(b, () => {
			const sel = b.closest('.input-group').querySelector('select');
			return playRingtone(sel.value || b.dataset.inherited, currentModel());
		})));
	}

	/** Live colouring: a field turns blue when given a value, grey when cleared. */
	function wireSettings() {
		$$('.op-field').forEach((f) => {
			const el = f.querySelector('[data-setting]');
			const sync = () => { f.classList.toggle('op-set', el.value !== ''); f.classList.toggle('op-inh', el.value === ''); };
			el.addEventListener('input', sync);
			el.addEventListener('change', sync);
			f.querySelector('.op-reset').onclick = (e) => { e.preventDefault(); const box = f.querySelector('.op-dist'); if (box && box._reset) box._reset(); else el.value = ''; sync(); };
		});
		wireDistinctive();
	}
	const readSettings = () => {
		const out = {};
		$$('[data-setting]').forEach((el) => { if (el.value !== '') out[el.dataset.setting] = el.value; });
		return out;
	};

	/** `from` = 'template' | 'parent' when this object inherits keys, else null. */
	function keyTypeOptions(selected, from) {
		const opts = [];
		opts.push(`<option value="" ${selected === '' ? 'selected' : ''}>${from ? 'Use ' + from : '(unused)'}</option>`);
		if (from) opts.push(`<option value="none" ${selected === 'none' ? 'selected' : ''}>Blank (hide ${from} key)</option>`);
		Object.entries(cache.keytypes).forEach(([t, d]) => {
			if (t === 'none') return;
			opts.push(`<option value="${esc(t)}" ${selected === t ? 'selected' : ''}>${esc(d.label)}</option>`);
		});
		return opts.join('');
	}

	/** Key grid. `own` = keys stored on this object, `effective` = what the phone gets (device only). */
	/**
	 * Key grid. `own` = keys stored on this object. On a phone, `tpl` = what its
	 * template chain puts on each key (resolved labels), shown beside the
	 * phone's own override.
	 */
	function keysEditor(count, own, tpl, isDevice) {
		return keysToolbar(count, isDevice, !!tpl) + bankTable(count, own, tpl, isDevice, 'line');
	}

	const describeKey = (k) => {
		if (!k || k.type === 'none') return '—';
		const type = (cache.keytypes[k.type]?.label || k.type).split(' (')[0];
		if (k.type === 'line') return `Line ${k.account || 1}${k.label ? ' (' + k.label + ')' : ''}`;
		return `${type}: ${k.label || k.value}${k.label && k.value && k.label !== k.value ? ' · ' + k.value : ''}`;
	};

	function bankTable(count, own, tpl, isDevice, bank) {
		const byPos = {};
		own.filter((k) => k.bank === bank).forEach((k) => (byPos[k.position] = k));
		const fromTpl = (tpl && tpl[bank]) || {};
		const from = tpl ? (isDevice ? 'template' : 'parent') : null;
		let rows = '';
		for (let p = 1; p <= count; p++) {
			const k = byPos[p] || { type: '', value: '', label: '', account: 1 };
			const t = fromTpl[p];
			const hidden = p > 12 && !byPos[p] && !t;
			const cls = [hidden ? 'op-more' : '', from && byPos[p] ? 'op-override' : '', from && !byPos[p] && t ? 'op-inherited' : ''].join(' ');
			const tplRaw = t ? { type: t.type, value: t.raw_value ?? t.value ?? '', label: t.raw_label ?? t.label ?? '', account: t.account || 1 } : null;
			const orig = { type: k.type || '', value: k.value || '', label: k.label || '', account: +k.account || 1 };
			rows += `<tr data-pos="${p}" class="${cls}" data-tpl="${esc(JSON.stringify(tplRaw))}" data-orig="${esc(JSON.stringify(orig))}">
				<td class="text-muted op-handle" draggable="true" title="Drag to move this key">&#8942;&#8942; ${p}</td>
				${from ? `<td class="op-tplcol">${esc(describeKey(t))}</td>` : ''}
				<td><select class="form-control form-control-sm" data-k="type">${keyTypeOptions(k.type, from)}</select></td>
				<td><input class="form-control form-control-sm" data-k="value" value="${esc(k.value)}" list="op-targets"></td>
				<td><input class="form-control form-control-sm" data-k="label" value="${esc(k.label)}" placeholder="auto from name"></td>
				<td><input class="form-control form-control-sm" data-k="account" type="number" min="1" max="16" value="${byPos[p] ? esc(k.account || 1) : ''}" placeholder="${esc(t ? t.account || 1 : 1)}" title="Which of the phone's accounts (Lines above) a Line key is for" style="width:5em"></td></tr>`;
		}
		const head = from
			? `<th>#</th><th>From the ${from}</th><th>This ${isDevice ? 'phone' : 'template'}</th><th>Value</th><th>Label</th><th>Line</th>`
			: '<th>#</th><th>Type</th><th>Value</th><th>Label</th><th>Line</th>';
		return `<table class="table table-bordered table-sm table-striped table-hover op-keys" data-bank="${bank}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
	}

	function keysToolbar(count, isDevice, inherits = isDevice) {
		const targets = cache.targets.map((t) => `<option value="${esc(t.value)}">${esc(t.label)} [${esc(t.category)}${t.hint ? ', BLF' : ''}]</option>`).join('');
		return `<datalist id="op-targets">${targets}</datalist>
			<div class="op-toolbar">
				<button class="btn btn-sm btn-default" data-toggle-more>Show all ${count} keys</button>
				<span class="ml-3">Fill BLF keys with
					<select class="form-control form-control-sm d-inline-block" style="width:auto" id="op-fill-exts" multiple size="1">${cache.extensions.map((x) => `<option value="${esc(x.extension)}">${esc(x.extension + ' ' + x.name)}</option>`).join('')}</select>
					starting at key <input type="number" min="1" max="${count}" value="2" id="op-fill-start" class="form-control form-control-sm d-inline-block" style="width:5em">
					<button class="btn btn-sm btn-default" id="op-fill">Fill</button>
					<button class="btn btn-sm btn-default" id="op-fill-all">All extensions</button>
				</span>
			</div>
			<div class="op-legend small">${inherits
				? `<span><span class="op-swatch op-swatch-set"></span> Set on this ${isDevice ? 'phone' : 'template'}</span><span><span class="op-swatch op-swatch-inh"></span> Comes from the ${isDevice ? 'template' : 'parent template'}</span>` : ''}<span><span class="op-swatch op-swatch-changed"></span> Changed, not saved yet</span></div>
			<p class="small text-muted">${inherits
				? `Keys follow the ${isDevice ? 'template' : 'parent template'} unless you pick something here. `
				: ''}Drag a key by its <b>&#8942;&#8942;</b> number to move it; the keys in between shift. Fill writes into the grid below (highlighted); nothing is saved until you click Save. Leave a label blank to use the person's current name (renames update phones automatically). <code>{ext}</code> means the phone's own extension (e.g. <code>*21{ext}</code> follow-me toggle).</p>`;
	}

	/** Fill consecutive BLF keys in the grid (line bank), overwriting what is there. Not saved until Save. */
	function fillGrid(exts, start, exclude = []) {
		const list = exts.filter((x) => !exclude.includes(x));
		const rows = $$('.op-keys[data-bank="line"] tbody tr');
		let pos = start;
		const filled = [];
		for (const ext of list) {
			const tr = rows.find((r) => +r.dataset.pos === pos);
			if (!tr) break;
			tr.querySelector('[data-k="type"]').value = 'blf';
			tr.querySelector('[data-k="value"]').value = ext;
			tr.querySelector('[data-k="label"]').value = '';
			tr.classList.add('op-changed', 'op-show');
			filled.push(pos);
			pos++;
		}
		if (!filled.length) return say('Nothing to fill (no keys left after that position, or no extensions selected).', 'warning');
		const skipped = list.length - filled.length;
		say(`Filled keys ${filled[0]}–${filled[filled.length - 1]} with ${filled.length} extension(s)${skipped ? ` (${skipped} didn't fit)` : ''}. Not saved yet — click Save to apply.`, 'info');
		rows.find((r) => +r.dataset.pos === filled[0])?.scrollIntoView({ block: 'center', behavior: 'smooth' });
	}

	function wireKeys(exclude = []) {
		const more = $('[data-toggle-more]');
		if (more) more.onclick = (e) => { e.preventDefault(); $$('.op-keys tr.op-more').forEach((r) => r.classList.toggle('op-show')); };
		const start = () => +$('#op-fill-start').value || 1;
		$('#op-fill').onclick = (e) => {
			e.preventDefault();
			const exts = Array.from($('#op-fill-exts').selectedOptions).map((o) => o.value);
			if (!exts.length) return say('Pick one or more extensions to fill first.', 'warning');
			fillGrid(exts, start(), exclude);
		};
		$('#op-fill-all').onclick = (e) => { e.preventDefault(); fillGrid(cache.extensions.map((x) => x.extension), start(), exclude); };
		$$('.op-keys select, .op-keys input').forEach((el) => el.addEventListener('change', () => el.closest('tr').classList.add('op-changed')));
		wireDrag();
		// The Line box only counts on a key of this row's own: changing it on a
		// row that follows the template copies the template's key here with the
		// new line (a blank row becomes a line key), so it saves instead of
		// being dropped.
		// A template row's Line box is blank with the template's line as a hint.
		// Fill the hint in on focus / click, so the spinner arrows step from
		// it (1 → 2) instead of from blank (→ 1); put it back if nothing changed.
		$$('.op-keys [data-k="account"]').forEach((inp) => {
			const prefill = () => {
				if (inp.value !== '') return;
				inp.value = inp.placeholder || '1';
				inp.dataset.prefilled = '1';
				inp.select();
			};
			inp.addEventListener('pointerdown', prefill);
			inp.addEventListener('focus', prefill);
			inp.addEventListener('blur', () => {
				const typeSel = inp.closest('tr').querySelector('[data-k="type"]');
				if (inp.dataset.prefilled && typeSel.value === '') inp.value = '';
				delete inp.dataset.prefilled;
			});
		});
		$$('.op-keys [data-k="account"]').forEach((inp) => (inp.onchange = () => {
			const tr = inp.closest('tr');
			const typeSel = tr.querySelector('[data-k="type"]');
			if (typeSel.value !== '' && typeSel.value !== 'none') return;
			const t = inherits(tr) ? rowTpl(tr) : null;
			const base = t && !isEmpty(t) ? t : { type: 'line', value: '', label: '' };
			typeSel.value = base.type;
			tr.querySelector('[data-k="value"]').value = base.value ?? '';
			tr.querySelector('[data-k="label"]').value = base.label ?? '';
			if (inherits(tr)) {
				tr.classList.toggle('op-override', true);
				tr.classList.toggle('op-inherited', false);
			}
		}));
		// Picking a known target fills the type for you.
		$$('.op-keys [data-k="value"]').forEach((inp) => (inp.onchange = () => {
			const t = cache.targets.find((x) => x.value === inp.value);
			const typeSel = inp.closest('tr').querySelector('[data-k="type"]');
			if (t && (!typeSel.value || typeSel.value === 'none')) typeSel.value = t.type;
		}));
	}

	// ---- drag to reorder keys -----------------------------------------------
	// Moving works on what the phone actually gets (own key, else the inherited
	// one) and then stores only what differs from the template: a key that ends
	// up where the template already has it goes back to "Use template", and an
	// inherited key keeps its automatic label (so renames still flow through).
	const rowKey = (tr) => ({
		type: tr.querySelector('[data-k="type"]').value,
		value: tr.querySelector('[data-k="value"]').value,
		label: tr.querySelector('[data-k="label"]').value,
		account: +tr.querySelector('[data-k="account"]').value || 1,
	});
	const rowTpl = (tr) => { try { return JSON.parse(tr.dataset.tpl || 'null'); } catch (e) { return null; } };
	const inherits = (tr) => !!tr.querySelector('.op-tplcol');
	const isEmpty = (k) => !k || k.type === '' || k.type === 'none';
	/** What this position shows on the phone. */
	function effectiveKey(tr) {
		const own = rowKey(tr);
		if (own.type === 'none') return { type: '' };
		if (own.type !== '') return own;
		const t = inherits(tr) ? rowTpl(tr) : null;
		return t && t.type !== 'none' ? { ...t } : { type: '' };
	}
	const sameKey = (a, b) => (isEmpty(a) && isEmpty(b)) || (!isEmpty(a) && !isEmpty(b) && a.type === b.type && String(a.value) === String(b.value) && String(a.label) === String(b.label) && (a.type !== 'line' || +a.account === +b.account));
	function setRow(tr, k) {
		const t = inherits(tr) ? rowTpl(tr) : null;
		let own;
		if (t && sameKey(k, t)) own = { type: '', value: '', label: '', account: 1 }; // follows the template again
		else if (isEmpty(k)) own = { type: t && !isEmpty(t) ? 'none' : '', value: '', label: '', account: 1 };
		else own = k;
		tr.querySelector('[data-k="type"]').value = own.type;
		tr.querySelector('[data-k="value"]').value = own.value ?? '';
		tr.querySelector('[data-k="label"]').value = own.label ?? '';
		tr.querySelector('[data-k="account"]').value = own.type === '' ? '' : own.account || 1;
		if (inherits(tr)) {
			tr.classList.toggle('op-override', own.type !== '');
			tr.classList.toggle('op-inherited', own.type === '' && !!t && !isEmpty(t));
		}
		// yellow = differs from what is saved (dragging back clears it)
		tr.classList.toggle('op-changed', JSON.stringify(rowKey(tr)) !== tr.dataset.orig);
	}
	/** Move the key at row index `from` to `to`; the keys in between shift by one. */
	function moveKey(table, from, to) {
		const rows = Array.from(table.querySelectorAll('tbody tr'));
		if (from === to) return;
		const eff = rows.map(effectiveKey);
		const [k] = eff.splice(from, 1);
		eff.splice(to, 0, k);
		for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
			setRow(rows[i], eff[i]);
			rows[i].classList.add('op-show');
		}
		say(`Moved key ${from + 1} to ${to + 1}${Math.abs(to - from) > 1 ? ` (keys ${Math.min(from, to) + 1}–${Math.max(from, to) + 1} shifted)` : ''}. Not saved yet — click Save to apply.`, 'info');
	}
	const clearDropMarks = () => $$('.op-drop-above, .op-drop-below').forEach((x) => { x.classList.toggle('op-drop-above', false); x.classList.toggle('op-drop-below', false); });
	function wireDrag() {
		let src = null;
		$$('.op-keys').forEach((table) => {
			table.querySelectorAll('.op-handle').forEach((h) => {
				h.addEventListener('dragstart', (e) => {
					const tr = h.closest('tr');
					src = { table, index: Array.from(table.querySelectorAll('tbody tr')).indexOf(tr) };
					tr.classList.add('op-dragging');
					e.dataTransfer.effectAllowed = 'move';
					e.dataTransfer.setData('text/plain', String(src.index + 1));
				});
				h.addEventListener('dragend', () => { $$('.op-dragging').forEach((x) => x.classList.toggle('op-dragging', false)); clearDropMarks(); src = null; });
			});
			table.querySelectorAll('tbody tr').forEach((tr) => {
				tr.addEventListener('dragover', (e) => {
					if (!src || src.table !== table) return;
					e.preventDefault();
					const idx = Array.from(table.querySelectorAll('tbody tr')).indexOf(tr);
					clearDropMarks();
					tr.classList.add(idx > src.index ? 'op-drop-below' : 'op-drop-above');
				});
				tr.addEventListener('drop', (e) => {
					if (!src || src.table !== table) return;
					e.preventDefault();
					moveKey(table, src.index, Array.from(table.querySelectorAll('tbody tr')).indexOf(tr));
				});
			});
		});
	}

	const readKeys = () => $$('.op-keys tbody tr').map((tr) => ({
		bank: tr.closest('table').dataset.bank,
		position: +tr.dataset.pos,
		type: tr.querySelector('[data-k="type"]').value,
		value: tr.querySelector('[data-k="value"]').value.trim(),
		label: tr.querySelector('[data-k="label"]').value.trim(),
		account: +tr.querySelector('[data-k="account"]').value || 1,
	})).filter((k) => k.type !== '');

	// Repeated keys are stored as key#2, key#3…; show them as typed.
	const rawText = (raw) => Object.entries(raw || {}).map(([k, v]) => `${k.replace(/#\d+$/, '')} = ${v}`).join('\n');

	// ---- device editor -------------------------------------------------------
	// ---- live sync status --------------------------------------------------
	const SYNC_TEXT = {
		current: ['success', 'Phone has the current configuration'],
		pending: ['info', 'Update sent; waiting for the phone to fetch it'],
		stale: ['warning', 'Changed, but the phone hasn\'t been told yet (use Update phone now)'],
		never: ['secondary', 'Phone has never fetched a configuration'],
		error: ['danger', 'The configuration can\'t be built (see the error above)'],
	};
	const fileName = (e) => {
		if (/\.cfg$/.test(e.path)) return /^\/y0+/.test(e.path) ? 'common config' : 'config';
		if (/-vpn\.tar$/.test(e.path)) return 'VPN profile';
		const m = e.path.match(/^\/a\/(wallpaper|ringtone|firmware)\//);
		return m ? m[1] : e.path;
	};
	const hms = (ts) => new Date(ts * 1000).toLocaleTimeString();
	let syncTimer = null;
	/** Show the sync state; with `watch` = {since, mode: 'save'|'push'} keep polling until the phone fetches. */
	async function showSync(id, watch = null) {
		clearTimeout(syncTimer);
		const box = $('#op-sync');
		if (!box) return;
		const st = await api('device.sync', { device: id, since: watch ? watch.since : 0 });
		const [kind, text] = SYNC_TEXT[st.sync] || ['secondary', st.sync];
		const last = st.last_seen ? ` · last fetch ${hms(st.last_seen)} from ${esc(st.last_ip)}` : '';
		if (!watch) {
			box.innerHTML = `<span class="badge badge-${kind} op-sync-badge">${esc(text)}</span><span class="small text-muted">${last}</span>`;
			if (st.sync === 'pending') showSync(id, { since: st.now - 120, mode: 'save', started: st.now });
			return;
		}
		const fetched = st.events.filter((e) => e.status === 200);
		const gotConfig = fetched.some((e) => fileName(e) === 'config');
		const failed = st.events.filter((e) => e.status >= 400 && e.status !== 404 && e.status !== 401);
		const elapsed = st.now - (watch.started || watch.since);
		const files = [...new Set(fetched.map(fileName))].join(', ');
		let html;
		let done = false;
		if (watch.mode === 'save' && st.sync === 'current' && !gotConfig && elapsed < 3) {
			html = '<span class="badge badge-success op-sync-badge">Saved. Nothing changed for the phone</span>';
			done = true;
		} else if (watch.mode === 'save' && st.sync === 'stale') {
			html = `<span class="badge badge-warning op-sync-badge">Saved, but not sent to the phone</span><span class="small text-muted">${st.auto_resync ? ' The update request failed; see Activity, or use Update phone now.' : ' Automatic updates are off (Settings); use Update phone now.'}</span>`;
			done = true;
		} else if (gotConfig && (st.sync === 'current' || watch.mode === 'push')) {
			const t = fetched.filter((e) => fileName(e) === 'config').pop();
			html = `<span class="badge badge-success op-sync-badge">&#10003; Phone fetched its configuration at ${hms(t.ts)}</span><span class="small text-muted"> from ${esc(t.ip)} · ${esc(files)}${elapsed < 60 ? ` · ${elapsed}s after the update` : ''}</span>`;
			// keep listening briefly for the files that follow the config
			done = elapsed > 20 || /firmware/.test(files);
		} else if (elapsed > 120) {
			html = `<span class="badge badge-warning op-sync-badge">No fetch after 2 minutes</span><span class="small text-muted"> The phone may be offline, on a call it won't interrupt, or its provisioning is stuck. Check Activity, or try Reboot phone.</span>`;
			done = true;
		} else {
			html = `<span class="badge badge-info op-sync-badge"><span class="op-spin"></span> ${watch.mode === 'push' ? 'Update request sent' : 'Saved; update sent'}, waiting for the phone… ${elapsed}s</span>${files ? `<span class="small text-muted"> got so far: ${esc(files)}</span>` : ''}`;
		}
		if (failed.length) html += `<div class="small text-danger">Errors: ${failed.map((e) => `${esc(e.path)} → ${e.status} ${esc(e.detail)}`).join('; ')}</div>`;
		box.innerHTML = html;
		if (!done && document.body.contains(box)) syncTimer = setTimeout(() => showSync(id, watch).catch(() => {}), 1500);
	}

	async function deviceEditor(id, opts = {}) {
		await lookups();
		const d = id ? await api('device.get', { device: id }) : {
			mac: '', model: 'T87W', name: '', template_id: null, enabled: true, settings: {}, raw: {}, lines: [{ account: 1, extension: '' }], keys: [], line_keys: 84,
		};
		const model = cache.models.find((m) => m.id === d.model) || cache.models[0];
		const lineRows = (d.lines.length ? d.lines : [{ account: 1, extension: '' }]).map((l) => lineRow(l)).join('');
		const tv = d.template_view || { name: null, chain: [], settings: {}, keys: {} };
		const nKeys = d.keys.filter((k) => k.type !== '').length;
		const nSettings = Object.keys(d.settings || {}).filter((k) => k !== 'expansion_modules').length;
		const nRaw = Object.keys(d.raw || {}).length;
		main.innerHTML = `
			<div class="op-toolbar"><a href="#" id="op-back">&larr; Phones</a></div>
			<h3>${id ? esc(d.name || d.mac_pretty) : 'Add phone'}</h3>
			${id ? `<div class="alert ${tv.name ? 'alert-secondary' : 'alert-warning'} op-tplbox">
				${tv.name
					? `Uses template <b>${tv.chain.map((t) => esc(t.name)).join(' → ')}</b> <a href="#" id="op-goto-tpl" class="ml-2">Edit template &rarr;</a>`
					: 'No template: everything below comes from the built-in defaults and this phone.'}
				<div class="small mt-1">Overrides on this phone: <b>${nKeys}</b> key(s) · <b>${nSettings}</b> setting(s) · <b>${nRaw}</b> raw key(s). Everything else follows the template.</div>
			</div>` : ''}
			${d.render_error ? `<div class="alert alert-danger">${esc(d.render_error)}</div>` : ''}
			${(d.warnings || []).length ? `<div class="alert alert-warning">${d.warnings.map(esc).join('<br>')}</div>` : ''}
			${id && d.effective && d.effective.tunnel_bound && d.effective.vpn_client !== null ? `<div class="small text-warning mb-2">This phone provisions through its VPN tunnel: a full VPN rebuild in System Admin (new CA) cuts it off until it is repointed. See Settings.</div>` : ''}
			${id && d.effective && d.effective.vpn_unavailable ? `<div class="alert alert-danger">VPN profile unavailable: ${esc(d.effective.vpn_unavailable)}. Updates to this phone are held until it is back.</div>` : ''}
			${id && d.effective && d.effective.vpn_cert ? (() => {
				const c = d.effective.vpn_cert, now = Date.now() / 1000;
				const parts = [['certificate', c.expires], ['CA', c.caExpires], ['CRL', c.crlExpires]].filter(([, t]) => t);
				const soon = parts.some(([, t]) => t - now < 30 * 86400);
				return `<div class="small ${soon ? 'text-danger' : 'text-muted'} mb-2">VPN client ${esc(d.effective.vpn_client)} expires: ${parts.map(([n, t]) => `${n} ${esc(new Date(t * 1000).toISOString().slice(0, 10))} (${Math.floor((t - now) / 86400)} days)`).join(' · ')}</div>`;
			})() : ''}
			${id && d.effective && d.effective.features && Object.keys(d.effective.features).length ? `<div class="small text-muted mb-2">Add-on features: ${Object.entries(d.effective.features).map(([f, sl]) => `<b>${esc(f)}</b> (${Object.entries(sl).map(([k, n]) => (k.startsWith('softkey') ? 'softkey ' : 'hidden key ') + n).join(', ')})`).join(' · ')}</div>` : ''}
			${id ? '<div id="op-sync" class="op-sync"></div>' : ''}
			<div class="form-row">
				<div class="form-group col-md-3"><label>MAC address</label><input class="form-control" id="op-mac" value="${esc(d.mac_pretty || d.mac)}" placeholder="c4:fc:22:a1:b2:c3"></div>
				<div class="form-group col-md-2"><label>Model</label><select class="form-control" id="op-model">${cache.models.map((m) => `<option value="${esc(m.id)}" ${m.id === d.model ? 'selected' : ''}>${esc(m.name)}${m.verified ? '' : ' *'}</option>`).join('')}</select></div>
				<div class="form-group col-md-3"><label>Name</label><input class="form-control" id="op-name" value="${esc(d.name)}" placeholder="defaults to the first line"></div>
				<div class="form-group col-md-3"><label>Template</label><select class="form-control" id="op-template"><option value="">(none)</option>${cache.templates.map((t) => `<option value="${t.id}" ${t.id === d.template_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
				<div class="form-group col-md-1"><label>Enabled</label><select class="form-control" id="op-enabled"><option value="1">Yes</option><option value="0" ${d.enabled ? '' : 'selected'}>No</option></select></div>
			</div>
			<h4>Lines</h4>
			<table class="table table-bordered table-sm table-striped" id="op-lines"><thead><tr><th>Account</th><th>Extension</th><th>Label</th><th></th></tr></thead><tbody>${lineRows}</tbody></table>
			<button class="btn btn-sm btn-default" id="op-add-line">Add line</button>
			<ul class="nav nav-tabs mt-3" id="op-subtabs">
				<li class="nav-item"><a class="nav-link active" href="#" data-sub="keys">Keys</a></li>
				<li class="nav-item"><a class="nav-link" href="#" data-sub="settings">Settings</a></li>
				<li class="nav-item"><a class="nav-link" href="#" data-sub="raw">Raw keys</a></li>
				${id ? '<li class="nav-item"><a class="nav-link" href="#" data-sub="config">Config preview</a></li><li class="nav-item"><a class="nav-link" href="#" data-sub="activity">Activity</a></li><li class="nav-item"><a class="nav-link" href="#" data-sub="screen">Screen</a></li>' : ''}
			</ul>
			<div class="tab-content display op-panel">
			<div class="op-sub" data-pane="keys">${keysEditor(model.lineKeys || 0, d.keys, tv.keys, true)}
				${model.expansion ? `<div class="form-inline mb-2"><label class="mr-2">Expansion modules attached</label><select class="form-control form-control-sm" data-setting="expansion_modules">${[0, 1, 2, 3, 4, 5, 6].slice(0, model.expansion.modules + 1).map((n) => `<option value="${n}" ${String(d.settings.expansion_modules || 0) === String(n) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
				${model.expansion ? Array.from({ length: model.expansion.modules }, (_, i) => `<details class="mb-2" ${d.keys.some((k) => k.bank === 'exp' + (i + 1)) ? 'open' : ''}><summary>Expansion module ${i + 1} (${model.expansion.keysPerModule} keys)</summary>${bankTable(model.expansion.keysPerModule, d.keys, tv.keys, true, 'exp' + (i + 1))}</details>`).join('') : ''}</div>
			<div class="op-sub d-none" data-pane="settings">${settingsForm(d.settings, tv.settings, 'phone', tv.name ? 'template ' + tv.name : 'defaults', tv.sources)}</div>
			<div class="op-sub d-none" data-pane="raw"><p class="small text-muted">One <code>key = value</code> per line, written last (after templates). Use for anything the settings don't cover. <code>%NULL%</code> clears a value on the phone.</p><textarea class="form-control op-mono" rows="12" id="op-raw">${esc(rawText(d.raw))}</textarea></div>
			<div class="op-sub d-none" data-pane="config"><pre class="op-pre" id="op-config">Loading…</pre></div>
			<div class="op-sub d-none" data-pane="activity"><div id="op-dev-events">Loading…</div></div>
			<div class="op-sub d-none" data-pane="screen">
				<div class="op-toolbar"><button class="btn btn-default" id="op-shot">Capture screen</button><span class="small text-muted" id="op-shot-info"></span></div>
				<div id="op-shot-box" class="op-shot"></div>
			</div>
			</div>
			<div class="op-toolbar op-actions">
				<button class="btn btn-primary" id="op-save">Save</button>
				${id ? `<button class="btn btn-default" id="op-push">Update phone now</button>
				<button class="btn btn-default" id="op-reboot">Reboot phone</button>
				<button class="btn btn-default" id="op-rearm" title="Allow the shared bootstrap credential again (after a factory reset)">Re-arm (factory reset)</button>
				<button class="btn btn-danger float-right" id="op-delete">Delete</button>` : ''}
			</div>
			${id ? `<p class="small text-muted">Phone web login: <code>admin</code> / <span id="op-adminpw">${esc(d.admin_password)}</span> <a href="#" id="op-adminpw-show">show</a> (${esc(d.admin_password_source)} password)</p>` : ''}
			${id ? `<p class="small text-muted">Provisioning user <code>${esc(d.prov_user)}</code> · firmware ${esc(d.last_fw || 'unknown')} · last fetch ${ago(d.last_seen)} from ${esc(d.last_ip || '—')}${d.claimable ? ' · <b>accepts the bootstrap credential</b>' : ''}</p>` : ''}`;

		$('#op-back').onclick = (e) => { e.preventDefault(); devices(); };
		if ($('#op-adminpw-show')) $('#op-adminpw-show').onclick = (e) => { e.preventDefault(); guard(null, async () => { const r = await api('device.get', { device: id, reveal: true }); $('#op-adminpw').textContent = r.admin_password; e.target.remove(); }); };
		if ($('#op-shot')) $('#op-shot').onclick = (e) => guard(e.target, async () => {
			$('#op-shot-info').textContent = 'Capturing…';
			try {
				const s = await api('device.screenshot', { device: id });
				$('#op-shot-box').innerHTML = `<img alt="Phone screen" src="data:${s.mime};base64,${s.data}">`;
				$('#op-shot-info').textContent = `Captured ${new Date(s.ts * 1000).toLocaleTimeString()} via ${s.host}`;
			} catch (err) {
				$('#op-shot-info').textContent = '';
				throw err;
			}
		});
		if ($('#op-goto-tpl')) $('#op-goto-tpl').onclick = (e) => { e.preventDefault(); selectTab('templates'); templateEditor(d.template_id); };
		$('#op-add-line').onclick = () => {
			const n = $$('#op-lines tbody tr').length + 1;
			$('#op-lines tbody').insertAdjacentHTML('beforeend', lineRow({ account: n, extension: '' }));
			wireLines();
		};
		wireLines();
		$$('#op-subtabs [data-sub]').forEach((a) => (a.onclick = async (e) => {
			e.preventDefault();
			$$('#op-subtabs .nav-link').forEach((x) => x.classList.toggle('active', x === a));
			$$('.op-sub').forEach((p) => p.classList.toggle('d-none', p.dataset.pane !== a.dataset.sub));
			if (a.dataset.sub === 'config') $('#op-config').textContent = (await api('render', { device: id })).text;
			if (a.dataset.sub === 'activity') $('#op-dev-events').innerHTML = eventsTable(await api('events', { mac: d.mac, limit: 100 }));
			if (a.dataset.sub === 'screen' && !$('#op-shot-box img')) $('#op-shot').click();
		}));
		wireKeys(d.lines.map((l) => l.extension));
		wireSettings();
		$('#op-save').onclick = (e) => guard(e.target, async () => {
			const lines = $$('#op-lines tbody tr').map((tr) => {
				const ext = tr.querySelector('[data-l="extension"]').value;
				const line = { account: +tr.querySelector('[data-l="account"]').value, extension: ext, label: tr.querySelector('[data-l="label"]').value };
				if (ext === '__custom__') {
					line.extension = '';
					line.custom = {};
					tr.querySelectorAll('[data-c]').forEach((i) => { if (i.value !== '') line.custom[i.dataset.c] = i.value; });
				}
				return line;
			}).filter((l) => l.extension !== '' || l.custom);
			const before = id ? await api('device.sync', { device: id }) : null;
			const saved = await api('device.save', {
				id: id || undefined, mac: $('#op-mac').value, model: $('#op-model').value, name: $('#op-name').value,
				template: $('#op-template').value || null, enabled: $('#op-enabled').value === '1',
				lines, settings: readSettings(), raw: $('#op-raw').value, keys: readKeys(),
			});
			deviceEditor(saved.id, { watch: before ? { since: before.now, started: before.now, mode: 'save' } : null });
		});
		if (id) {
			showSync(id, opts.watch || null).catch(() => {});
			$('#op-push').onclick = (e) => guard(e.target, async () => {
				const before = await api('device.sync', { device: id });
				const res = await api('resync', { devices: [id] });
				if (!res[0] || !res[0].ok) return report(res);
				showSync(id, { since: before.now, started: before.now, mode: 'push' });
			});
			$('#op-reboot').onclick = (e) => confirm('Reboot this phone now?') && guard(e.target, async () => report(await api('resync', { devices: [id], reboot: true })));
			$('#op-rearm').onclick = (e) => confirm('Issue new credentials and accept the bootstrap credential until the phone fetches again?') && guard(e.target, async () => { await api('device.rearm', { device: id }); say('Re-armed'); deviceEditor(id); });
			$('#op-delete').onclick = (e) => confirm('Delete this phone from OpenProv?') && guard(e.target, async () => { await api('device.delete', { device: id }); say('Deleted'); devices(); });
		}
	}

	function lineRow(l) {
		const c = (l.custom && !Array.isArray(l.custom)) ? l.custom : null;
		return `<tr><td><input class="form-control form-control-sm" type="number" min="1" max="16" data-l="account" value="${esc(l.account)}" style="width:5em"></td>
			<td><select class="form-control form-control-sm" data-l="extension"><option value="">—</option><option value="__custom__" ${c ? 'selected' : ''}>Other server (custom account)…</option>${cache.extensions.map((x) => `<option value="${esc(x.extension)}" ${!c && x.extension === l.extension ? 'selected' : ''}>${esc(x.extension + ' ' + x.name)}</option>`).join('')}</select>
				<div class="form-row mt-1 op-custom ${c ? '' : 'd-none'}">
					${['server', 'port', 'user', 'auth', 'secret', 'display_name'].map((f) => `<div class="col"><input class="form-control form-control-sm" data-c="${f}" placeholder="${f.replace('_', ' ')}" value="${esc(c?.[f] || '')}" ${f === 'secret' ? 'type="password"' : ''}></div>`).join('')}
				</div></td>
			<td><input class="form-control form-control-sm" data-l="label" value="${esc(l.label || '')}" placeholder="auto"></td>
			<td><button class="btn btn-sm btn-link" data-remove-line>remove</button></td></tr>`;
	}
	function wireLines() {
		$$('[data-remove-line]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); b.closest('tr').remove(); }));
		$$('[data-l="extension"]').forEach((sel) => (sel.onchange = () => sel.closest('td').querySelector('.op-custom').classList.toggle('d-none', sel.value !== '__custom__')));
	}

	// ---- templates -----------------------------------------------------------
	async function templates() {
		// Only the list (with phone counts) is needed here; the editor loads the rest.
		cache.templates = await api('templates.list');
		const byId = Object.fromEntries(cache.templates.map((t) => [t.id, t]));
		main.innerHTML = `
			<div class="op-toolbar"><button class="btn btn-primary" id="op-add-tpl">Add template</button></div>
			<table class="table table-bordered table-striped table-sm op-table"><thead><tr><th>Name</th><th>Inherits from</th><th>Description</th><th>Phones</th></tr></thead>
			<tbody>${cache.templates.map((t) => `<tr><td><a href="#" data-edit-tpl="${t.id}">${esc(t.name)}</a></td><td>${esc(t.parent_id ? byId[t.parent_id]?.name : '—')}</td><td>${esc(t.description)}</td><td>${t.devices}</td></tr>`).join('')}</tbody></table>
			<p class="text-muted small">Set phones up here: keys, settings and files live on templates. A template can inherit from another (built-in defaults &rarr; parent &rarr; template), and each phone only stores the few things that differ from its template.</p>`;
		$('#op-add-tpl').onclick = () => templateEditor(null);
		$$('[data-edit-tpl]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); templateEditor(+a.dataset.editTpl); }));
	}

	async function templateEditor(id) {
		await lookups();
		const t = id ? await api('template.get', { template: id }) : { name: '', parent_id: null, description: '', settings: {}, raw: {}, keys: [] };
		const maxKeys = Math.max(...cache.models.map((m) => m.lineKeys || 0));
		const pv = t.parent_view || { name: null, chain: [], settings: null, keys: {} };
		main.innerHTML = `
			<div class="op-toolbar"><a href="#" id="op-back">&larr; Templates</a></div>
			<h3>${id ? esc(t.name) : 'Add template'}</h3>
			<div class="form-row">
				<div class="form-group col-md-3"><label>Name</label><input class="form-control" id="op-tname" value="${esc(t.name)}"></div>
				<div class="form-group col-md-3"><label>Inherits from</label><select class="form-control" id="op-tparent"><option value="">(defaults only)</option>${cache.templates.filter((x) => x.id !== id).map((x) => `<option value="${x.id}" ${x.id === t.parent_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
				<div class="form-group col-md-6"><label>Description</label><input class="form-control" id="op-tdesc" value="${esc(t.description)}"></div>
			</div>
			<ul class="nav nav-tabs" id="op-subtabs">
				<li class="nav-item"><a class="nav-link active" href="#" data-sub="settings">Settings</a></li>
				<li class="nav-item"><a class="nav-link" href="#" data-sub="keys">Keys</a></li>
				<li class="nav-item"><a class="nav-link" href="#" data-sub="raw">Raw keys</a></li>
			</ul>
			<div class="tab-content display op-panel">
			${pv.name ? `<div class="alert alert-secondary op-tplbox">Inherits from <b>${pv.chain.map((x) => esc(x.name)).join(' → ')}</b> <a href="#" id="op-goto-parent" class="ml-2">Edit parent &rarr;</a>
				<div class="small mt-1">Set on this template: <b>${t.keys.filter((k) => k.type !== '').length}</b> key(s) · <b>${Object.keys(t.settings || {}).length}</b> setting(s). Everything else comes from the parent.</div></div>` : ''}
			<div class="op-sub" data-pane="settings">${settingsForm(t.settings, pv.settings, 'template', pv.name ? 'parent ' + pv.name : 'defaults', pv.sources)}</div>
			<div class="op-sub d-none" data-pane="keys"><p class="small text-muted">Keys beyond a model's key count are ignored for that model (T87W: 84).</p>${keysEditor(maxKeys, t.keys, pv.name ? pv.keys : null, false)}</div>
			<div class="op-sub d-none" data-pane="raw"><textarea class="form-control op-mono" rows="14" id="op-raw">${esc(rawText(t.raw))}</textarea></div>
			</div>
			<div class="op-toolbar op-actions">
				<button class="btn btn-primary" id="op-save">Save</button>
				${id ? '<button class="btn btn-default" id="op-copy">Copy…</button><button class="btn btn-danger float-right" id="op-delete">Delete</button>' : ''}
			</div>`;
		$('#op-back').onclick = (e) => { e.preventDefault(); templates(); };
		if ($('#op-goto-parent')) $('#op-goto-parent').onclick = (e) => { e.preventDefault(); templateEditor(t.parent_id); };
		wireSettings();
		$$('#op-subtabs [data-sub]').forEach((a) => (a.onclick = (e) => {
			e.preventDefault();
			$$('#op-subtabs .nav-link').forEach((x) => x.classList.toggle('active', x === a));
			$$('.op-sub').forEach((p) => p.classList.toggle('d-none', p.dataset.pane !== a.dataset.sub));
		}));
		wireKeys();
		$('#op-save').onclick = (e) => guard(e.target, async () => {
			const saved = await api('template.save', {
				id: id || undefined, name: $('#op-tname').value, parent: $('#op-tparent').value || null,
				description: $('#op-tdesc').value, settings: readSettings(), raw: $('#op-raw').value, keys: readKeys(),
			});
			await refreshLookups();
			say('Saved. Phones using this template were told to update.');
			templateEditor(saved.id);
		});
		if (id) {
			$('#op-copy').onclick = (e) => { const n = prompt('Name for the copy'); if (n) guard(e.target, async () => { const c = await api('template.copy', { template: id, name: n }); await refreshLookups(); templateEditor(c.id); }); };
			$('#op-delete').onclick = (e) => confirm('Delete this template? Phones using it keep their own settings.') && guard(e.target, async () => { await api('template.delete', { template: id }); await refreshLookups(); templates(); });
		}
	}

	// ---- add-on features -------------------------------------------------------
	const FEATURE_STATES = { on_talk: 'During a call', idle: 'Idle screen', ringing: 'Ringing (incoming)', calling: 'Calling (outgoing)', dialing: 'Dialing', held: 'Call on hold', conferenced: 'In a conference' };
	const kvText = (o) => Object.entries(o || {}).map(([k, v]) => `${k} = ${v}`).join('\n');

	async function features() {
		const list = await api('features.list');
		main.innerHTML = `
			<p class="text-muted small">Add-on features add things like custom softkeys to phones. Define one here, then switch it <b>On</b> in a template or phone (Settings &rarr; Add-on features). Each feature keeps its own softkey number and hidden line key, so features never collide. <b>Off</b> removes it from phones; blank leaves them alone.</p>
			<div class="op-toolbar"><button class="btn btn-primary" id="op-add-feature">Add feature</button></div>
			<table class="table table-bordered table-striped table-sm op-table"><thead><tr><th>Feature</th><th>Id</th><th>Type</th><th>Slot</th><th>Needs</th><th>Used by</th><th></th></tr></thead><tbody>
			${list.map((f) => `<tr>
				<td><a href="#" data-edit-feature="${esc(f.id)}"><b>${esc(f.name)}</b></a><div class="small text-muted">${esc(f.description)}</div></td>
				<td><code>${esc(f.id)}</code></td>
				<td>${f.custom ? (f.source && f.source.kind === 'advanced' ? 'Custom (advanced)' : 'Custom softkey') : 'Built-in'}</td>
				<td>${f.slot ? `${f.claims.softkey ? 'softkey ' + f.slot : ''}${f.claims.softkey && f.claims.lineKey ? ', ' : ''}${f.claims.lineKey ? (f.slot === 1 ? 'top free key' : f.slot + (f.slot === 2 ? 'nd' : f.slot === 3 ? 'rd' : 'th') + ' free key from the top') : ''}` : '<span class="text-danger">none</span>'}</td>
				<td class="small">${esc((f.requires || []).join(', '))}</td>
				<td class="small">${f.used_by.length ? f.used_by.map(esc).join('<br>') : '<span class="text-muted">—</span>'}</td>
				<td>${f.custom ? `<button class="btn btn-sm btn-link text-danger" data-del-feature="${esc(f.id)}">delete</button>` : ''}</td></tr>`).join('')}
			</tbody></table>`;
		$('#op-add-feature').onclick = () => featureEditor(null);
		$$('[data-edit-feature]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); featureEditor(list.find((f) => f.id === a.dataset.editFeature)); }));
		$$('[data-del-feature]').forEach((b) => (b.onclick = () => confirm(`Delete feature "${b.dataset.delFeature}"?`) && guard(b, async () => { await api('feature.delete', { id: b.dataset.delFeature }); await refreshLookups(); say('Deleted'); features(); })));
	}

	function featureEditor(f) {
		const src = (f && f.source) || {};
		const isNew = !f;
		const builtin = f && !f.custom;
		const kind = src.kind || (builtin ? 'builtin' : 'softkey_url');
		const states = src.states || ['on_talk'];
		const vars = (src.variables || []).concat([{}, {}]).slice(0, Math.max(3, (src.variables || []).length + 1));
		main.innerHTML = `
			<div class="op-toolbar"><a href="#" id="op-back">&larr; Features</a></div>
			<h3>${isNew ? 'Add feature' : esc(f.name)}</h3>
			${builtin ? '<div class="alert alert-secondary">Built-in feature (from the module\'s files). Its URL and label are settings: change them in a template or phone under Add-on features.</div>' : ''}
			<div class="form-row">
				<div class="form-group col-md-4"><label>Name</label><input class="form-control" id="op-f-name" value="${esc(f ? f.name : '')}" ${builtin ? 'disabled' : ''} placeholder="e.g. Door camera"></div>
				<div class="form-group col-md-3"><label>Id</label><input class="form-control" id="op-f-id" value="${esc(f ? f.id : '')}" ${isNew ? '' : 'disabled'} placeholder="door_camera"><small class="text-muted">Settings use <code>feature.&lt;id&gt;</code>; can't be changed later.</small></div>
				<div class="form-group col-md-5"><label>Description</label><input class="form-control" id="op-f-desc" value="${esc(src.description || '')}" ${builtin ? 'disabled' : ''}></div>
			</div>
			${builtin ? '' : `<div class="form-group"><label class="mr-3"><input type="radio" name="op-f-kind" value="softkey_url" ${kind === 'softkey_url' ? 'checked' : ''}> Softkey that opens a URL</label>
				<label><input type="radio" name="op-f-kind" value="advanced" ${kind === 'advanced' ? 'checked' : ''}> Advanced (config lines)</label></div>`}
			<div data-kind="softkey_url" class="${kind === 'softkey_url' ? '' : 'd-none'}">
				<div class="form-row">
					<div class="form-group col-md-3"><label>Softkey label</label><input class="form-control" id="op-f-label" maxlength="32" value="${esc(src.button_label || '')}" placeholder="Camera"></div>
					<div class="form-group col-md-9"><label>URL the phone opens (XML browser)</label><input class="form-control" id="op-f-url" value="${esc(src.url || '')}" placeholder="http://{pbx}:8080/camera/{ext}">
						<small class="text-muted"><code>{ext}</code> = the phone's extension, <code>{pbx}</code> = the PBX address the phone provisions from (the tunnel address for VPN phones), <code>{mac}</code> = its MAC. The page must return Yealink XML (e.g. a TextScreen or ImageScreen).</small></div>
				</div>
				<div class="form-group"><label>Show the softkey on</label><div>${Object.entries(FEATURE_STATES).map(([k, l]) => `<label class="mr-3"><input type="checkbox" data-f-state="${k}" ${states.includes(k) ? 'checked' : ''}> ${esc(l)}${k === 'on_talk' || k === 'idle' ? '' : ' <span class="text-muted small">(unverified)</span>'}</label>`).join('')}</div></div>
			</div>
			<div data-kind="advanced" class="${kind === 'advanced' || builtin ? '' : 'd-none'}">
				${builtin ? '' : `<div class="form-row">
					<div class="form-group col-md-4"><label>Needs</label><div>${Object.entries({ edk: 'Enhanced DSS keys (custom softkeys)', xml_browser: 'XML browser' }).map(([k, l]) => `<label class="d-block"><input type="checkbox" data-f-req="${k}" ${(src.requires || []).includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>
					<div class="form-group col-md-4"><label>Claims</label><div>
						<label class="d-block"><input type="checkbox" id="op-f-claim-key" ${src.claims && src.claims.lineKey ? 'checked' : ''}> a hidden line key (<code>{lineKey}</code>)</label>
						<label class="d-block"><input type="checkbox" id="op-f-claim-soft" ${src.claims && src.claims.softkey ? 'checked' : ''}> a softkey number (<code>{softkey}</code>)</label></div></div>
					<div class="form-group col-md-4"><label>Variables <span class="small text-muted">(become settings; use as <code>{id}</code>)</span></label>
						${vars.map((v) => `<div class="form-inline mb-1 op-f-var"><input class="form-control form-control-sm mr-1" style="width:7em" data-v="id" placeholder="id" value="${esc(v.id || '')}"><input class="form-control form-control-sm mr-1" style="width:9em" data-v="label" placeholder="label" value="${esc(v.label || '')}"><input class="form-control form-control-sm" style="width:12em" data-v="default" placeholder="default" value="${esc(v.default || '')}"></div>`).join('')}</div>
				</div>`}
				<div class="form-row">
					<div class="form-group col-md-6"><label>Config lines when <b>On</b></label><textarea class="form-control op-mono" rows="9" id="op-f-lines" ${builtin ? 'disabled' : ''}>${esc(builtin ? kvText(f.lines) : src.lines || '')}</textarea></div>
					<div class="form-group col-md-6"><label>Config lines when <b>Off</b> (removal)</label><textarea class="form-control op-mono" rows="9" id="op-f-remove" ${builtin ? 'disabled' : ''}>${esc(builtin ? kvText(f.remove) : src.remove || '')}</textarea></div>
				</div>
				<div class="form-group"><label>Global switches (turned on while the feature is On, never off)</label><textarea class="form-control op-mono" rows="2" id="op-f-globals" ${builtin ? 'disabled' : ''}>${esc(builtin ? kvText(f.globals) : src.globals || '')}</textarea>
					<small class="text-muted">One <code>key = value</code> per line. Placeholders: <code>{ext}</code> <code>{pbx}</code> <code>{mac}</code> <code>{lineKey}</code> <code>{softkey}</code> and your variables. Off lines matter: a phone keeps settings that are just left out of a later config.</small></div>
			</div>
			${!builtin && f ? `<details class="mb-3"><summary>Config this generates</summary><pre class="op-pre">${esc(kvText(f.lines))}\n\n# when Off:\n${esc(kvText(f.remove))}</pre></details>` : ''}
			${builtin ? '' : `<div class="op-toolbar op-actions"><button class="btn btn-primary" id="op-f-save">Save</button></div>`}`;
		$('#op-back').onclick = (e) => { e.preventDefault(); features(); };
		$$('[name="op-f-kind"]').forEach((r) => (r.onchange = () => $$('[data-kind]').forEach((d) => d.classList.toggle('d-none', d.dataset.kind !== r.value))));
		if (builtin) return;
		$('#op-f-save').onclick = (e) => guard(e.target, async () => {
			const k = (document.querySelector('[name="op-f-kind"]:checked') || {}).value || 'softkey_url';
			const data = { id: $('#op-f-id').value.trim(), name: $('#op-f-name').value.trim(), description: $('#op-f-desc').value.trim(), kind: k, create: isNew };
			if (k === 'softkey_url') {
				Object.assign(data, { button_label: $('#op-f-label').value.trim(), url: $('#op-f-url').value.trim(), states: $$('[data-f-state]').filter((c) => c.checked).map((c) => c.dataset.fState) });
			} else {
				Object.assign(data, {
					requires: $$('[data-f-req]').filter((c) => c.checked).map((c) => c.dataset.fReq),
					claims: { lineKey: $('#op-f-claim-key').checked ? 1 : 0, softkey: $('#op-f-claim-soft').checked ? 1 : 0 },
					variables: $$('.op-f-var').map((r) => ({ id: r.querySelector('[data-v="id"]').value.trim(), label: r.querySelector('[data-v="label"]').value.trim(), default: r.querySelector('[data-v="default"]').value })).filter((v) => v.id),
					lines: $('#op-f-lines').value, remove: $('#op-f-remove').value, globals: $('#op-f-globals').value,
				});
			}
			const saved = await api('feature.save', data);
			await refreshLookups();
			say(`Saved. Switch "${saved.name}" On in a template or phone (Settings → Add-on features).`);
			featureEditor(saved);
		});
	}

	// ---- files ---------------------------------------------------------------
	async function assets() {
		await lookups();
		const list = await api('assets.list');
		const [builtin, devs] = await Promise.all([api('ringtones.builtin'), api('devices.list')]);
		cache.builtin = builtin;
		const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.ceil(b / 1024) + ' KB');
		main.innerHTML = `
			<form class="form-inline op-toolbar" id="op-upload">
				<select class="form-control mr-2" name="kind"><option value="wallpaper">Wallpaper</option><option value="ringtone">Ringtone (WAV)</option><option value="firmware">Firmware (.rom)</option></select>
				<input type="file" class="form-control mr-2" name="file" required>
				<input class="form-control mr-2" name="model" placeholder="model (firmware, optional)">
				<button class="btn btn-primary">Upload</button>
			</form>
			<p class="small text-muted">Wallpapers are cropped and resized for each model's screen automatically. Assign files in a template or phone (Settings → Display / Audio / Provisioning).</p>
			<table class="table table-bordered table-striped table-sm op-table"><thead><tr><th>Kind</th><th>Name</th><th>Version</th><th>Model</th><th>Size</th><th>SHA-256</th><th></th></tr></thead>
			<tbody>${list.map((a) => `<tr><td>${esc(a.kind)}</td><td>${esc(a.name)}</td><td>${esc(a.version)}</td><td>${esc(a.model)}</td><td>${size(a.size)}</td><td><code class="small">${esc(a.sha256.slice(0, 16))}…</code></td><td>${a.kind === 'ringtone' ? `<button class="btn btn-sm btn-default" data-play-ref="asset:${a.id}" title="Listen">&#9654;</button> ` : ''}<button class="btn btn-sm btn-link text-danger" data-del-asset="${a.id}">delete</button></td></tr>`).join('') || '<tr><td colspan="7" class="text-muted">No files yet.</td></tr>'}</tbody></table>
			<h4 class="mt-4">Built-in ringtones</h4>
			<p class="small text-muted">Yealink's own ringtones can't ship with OpenProv, so they're copied from one of your phones (one per model) and kept on this PBX for listening. Templates and phones refer to them by name, e.g. <code>Resource:Ring6.wav</code>.</p>
			<div class="form-inline op-toolbar"><select class="form-control form-control-sm mr-2" id="op-rt-dev">${devs.filter((d) => d.last_ip).map((d) => `<option value="${d.id}">${esc((d.name || d.mac) + ' · ' + d.model)}</option>`).join('')}</select>
				<button class="btn btn-sm btn-default" id="op-rt-fetch">Fetch from this phone</button></div>
			${Object.keys(builtin).length ? Object.entries(builtin).map(([m, names]) => `<div class="mb-2"><b>${esc(m)}</b> <span class="small text-muted">(${names.length})</span><div class="op-rt-list">${names.map((n) => `<button class="btn btn-sm btn-default mr-1 mb-1" data-play-ref="Resource:${esc(n)}" data-play-model="${esc(m)}">&#9654; ${esc(n.replace(/\.wav$/i, ''))}</button>`).join('')}</div></div>`).join('')
				: '<p class="text-muted small">None fetched yet.</p>'}`;
		$$('[data-play-ref]').forEach((b) => (b.onclick = () => guard(b, () => playRingtone(b.dataset.playRef, b.dataset.playModel))));
		if ($('#op-rt-fetch')) $('#op-rt-fetch').onclick = (e) => guard(e.target, async () => {
			if (!$('#op-rt-dev').value) return say('No phone with a known address yet.', 'warning');
			say('Fetching ringtones from the phone…', 'info');
			const r = await api('ringtones.fetch', { device: +$('#op-rt-dev').value });
			say(`Fetched ${r.names.length} built-in ringtones for the ${r.model}.`);
			assets();
		});
		$('#op-upload').onsubmit = (e) => {
			e.preventDefault();
			const f = e.target;
			const file = f.file.files[0];
			if (!file) return say('Choose a file first.', 'warning');
			guard(f.querySelector('button'), async () => {
				const id = await uploadFile(file);
				const added = await api('asset.add', { kind: f.kind.value, name: file.name, model: f.model.value, upload: id });
				delete cache.models;
				say(added.duplicate ? `${file.name} is already uploaded (as ${added.name}); nothing new was added.` : 'Uploaded ' + file.name, added.duplicate ? 'info' : 'success');
				assets();
			});
		};
		$$('[data-del-asset]').forEach((b) => (b.onclick = () => confirm('Delete this file?') && guard(b, async () => { await api('asset.delete', { id: +b.dataset.delAsset }); delete cache.models; assets(); })));
	}

	// ---- discover ------------------------------------------------------------
	async function discover() {
		await lookups();
		const list = await api('discovered', { days: 14 });
		main.innerHTML = `
			<p class="text-muted">Phones that asked this server for a configuration but are not set up yet, and Yealink phones registered to the PBX that OpenProv does not manage.
			Point new phones at <code>${esc(cache.info.bootstrap_url)}</code> with the bootstrap credentials from Settings (DHCP option 66 or Yealink RPS).</p>
			<table class="table table-bordered table-striped table-sm op-table"><thead><tr><th>MAC</th><th>Model</th><th>IP</th><th>Seen</th><th>Source</th><th>Extension</th><th>Template</th><th></th></tr></thead>
			<tbody>${list.map((p, i) => `<tr data-i="${i}"><td><code>${esc(p.mac_pretty || '?')}</code></td><td>${esc(p.model || '?')}</td><td>${esc(p.ip)}</td><td>${ago(p.last_seen)}</td><td>${esc(p.source)}</td>
				<td><select class="form-control form-control-sm" data-adopt-ext><option value="">—</option>${cache.extensions.map((x) => `<option value="${esc(x.extension)}" ${x.extension === p.extension ? 'selected' : ''}>${esc(x.extension + ' ' + x.name)}</option>`).join('')}</select></td>
				<td><select class="form-control form-control-sm" data-adopt-tpl>${cache.templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></td>
				<td>${p.mac && p.model ? '<button class="btn btn-sm btn-primary" data-adopt>Adopt</button>' : '<span class="small text-muted">MAC unknown</span>'}</td></tr>`).join('') || '<tr><td colspan="8" class="text-muted">Nothing discovered in the last 14 days.</td></tr>'}</tbody></table>`;
		$$('[data-adopt]').forEach((b) => (b.onclick = () => {
			const tr = b.closest('tr');
			const p = list[+tr.dataset.i];
			guard(b, async () => {
				const d = await api('adopt', { mac: p.mac, model: p.model, extension: tr.querySelector('[data-adopt-ext]').value || null, template: tr.querySelector('[data-adopt-tpl]').value });
				say('Adopted. The phone gets its configuration at its next request.');
				deviceEditor(d.id);
			});
		}));
	}

	// ---- activity ------------------------------------------------------------
	function eventsTable(list) {
		return `<table class="table table-bordered table-sm table-striped op-table"><thead><tr><th>Time</th><th>MAC</th><th>IP</th><th>Request</th><th>Status</th><th>Detail</th></tr></thead><tbody>${list.map((e) =>
			`<tr class="${e.status >= 400 ? 'table-warning' : ''}"><td class="text-nowrap">${new Date(e.ts * 1000).toLocaleString()}</td><td><code>${esc(e.mac)}</code></td><td>${esc(e.ip)}</td><td>${esc(e.path)}</td><td>${e.status}</td><td>${esc(e.detail)}</td></tr>`).join('') || '<tr><td colspan="6" class="text-muted">No activity.</td></tr>'}</tbody></table>`;
	}
	async function events() {
		main.innerHTML = `<div class="op-toolbar"><input class="form-control d-inline-block" style="width:16em" id="op-ev-mac" placeholder="filter by MAC"> <button class="btn btn-default" id="op-ev-go">Refresh</button></div><div id="op-ev"></div>`;
		const load = async () => { const mac = $('#op-ev-mac').value.trim(); $('#op-ev').innerHTML = eventsTable(await api('events', mac ? { mac, limit: 300 } : { limit: 300 })); };
		$('#op-ev-go').onclick = () => load().catch(fail);
		await load();
	}

	// ---- settings ------------------------------------------------------------
	const SETTING_HELP = {
		internal_host: 'Address phones on the LAN use (blank = auto-detected).',
		external_host: 'Public DNS name of this PBX (e.g. pbx.example.com). Phones on the "Automatic" provisioning network (the default) use it for provisioning and SIP, so you can move them to another PBX by changing DNS. LAN phones need it to resolve to an address they can reach (split DNS or NAT hairpinning). Tunnel-bound VPN phones keep using the tunnel.',
		phone_scheme: 'https (recommended) or http (lab only). With https, plain-HTTP requests to /openprov/ are refused.',
		https_mode: 'auto: FreePBX\'s own HTTPS if it has one (System Admin Port Management or 443), else OpenProv\'s HTTPS service. freepbx / service: only that one.',
		https_port: 'FreePBX\'s HTTPS port for /openprov/. 0 = detect (System Admin\'s HTTPS ports, then 443).',
		service_port: 'Port of OpenProv\'s own HTTPS service (pm2), used when FreePBX\'s web server has no HTTPS. Runs as its own process, so a conflict on it never affects Apache. Certificate: Certificate Manager\'s default.',
		http_port: 'FreePBX\'s HTTP port, used only with phone_scheme http.',
		firewall_zones: 'FreePBX firewall zones OpenProv\'s HTTPS service port is opened in (custom service "OpenProv provisioning"). Not used when phones use FreePBX\'s own HTTPS (the firewall\'s Web Management service covers it). Comma-separated: trusted, internal, other, external.',
		bootstrap_user: 'Shared first-contact credential (DHCP option 66 / RPS). Only works for phones that are added and not yet claimed.',
		bootstrap_pass: '',
		allowed_networks: 'CIDRs allowed to provision (blank = any). E.g. 192.168.0.0/16, 10.8.0.0/24',
		internet_ports: 'Ports that answer internet (non-LAN, non-VPN) addresses, over HTTPS only. Default 443: close 443 in the firewall and nothing of OpenProv\'s is reachable from outside. Blank = LAN and VPN only. Add a port only if your router forwards the internet\'s 443 to it.',
		enforce_ua_mac: 'Refuse a MAC config when the User-Agent MAC differs.',
		auto_adopt: 'Create unknown phones automatically on first bootstrap contact.',
		auto_adopt_template: 'Template id for auto-adopted phones.',
		admin_password: 'Phone web admin password (not "admin").', user_password: 'Phone web user password.',
		auto_resync: 'Update phones right away when you save a change in OpenProv.',
		resync_on_apply_config: 'Also update phones after FreePBX Apply Config when their configuration changed (e.g. a renamed user). Turn off to only update phones by hand or at their next periodic check.',
		event_retention_days: 'Days of activity to keep.',
		vpn_external_remote: '"host port" added after the LAN address in VPN profiles, for off-site phones.',
		default_template_id: 'Template for new phones.',
		vpn_update_method: 'Phones with the VPN on. auto / notify = check-sync (works for every model now that tunnel-bound phones provision through the tunnel); reboot = reboot VPN phones through their web API; none = changes apply at the next reboot.',
		per_device_admin_password: 'Give every phone its own random 10-digit web admin password (derived from the MAC and a secret on this PBX; shown on each phone\'s page) instead of the shared one. A template or phone admin password still wins. Turning it on changes each phone\'s password at its next update.',
		device_secret: 'Secret that per-device admin passwords are derived from. Never shown; changing it (CLI) changes every per-device password.',
		vpn_provisioning_host: 'Address VPN phones on tunnel-bound models (T87W on 185.87.x) provision from once their tunnel is up. Blank = the VPN server\'s tunnel address (e.g. 10.8.0.1). Never the VPN endpoint address: those phones can\'t reach it while connected.',
		reboot_only_when_idle: 'Never reboot a phone that is on a call.',
		reboot_window: 'Only reboot VPN phones inside this window, e.g. 01:00-05:00 (blank = any time).',
		caller_photos: 'Show the caller\'s Contact Manager photo on ringing VPN phones (color Yealinks): the user\'s photo for an extension, a contact\'s from a shared group. FreePBX sends the phone a link with each call; photos are served over the VPN tunnel only, never to the LAN or the internet. Needs System Admin\'s VPN server. Apply Config after changing it. Per phone or template: setting "Caller photos".',
	};
	async function settings() {
		const [s, info] = await Promise.all([api('settings.get', { reveal: true }), api('info')]);
		cache.info = info;
		const rows = Object.entries(s).filter(([k]) => k !== 'internal_host_effective' && k !== 'device_secret' && !k.startsWith('dashboard_')).map(([k, v]) => {
			const input = typeof v === 'boolean'
				? `<select class="form-control form-control-sm" data-gs="${k}"><option value="1" ${v ? 'selected' : ''}>Yes</option><option value="0" ${v ? '' : 'selected'}>No</option></select>`
				: `<input class="form-control form-control-sm" data-gs="${k}" value="${esc(v)}" ${k === 'internal_host' ? `placeholder="${esc(s.internal_host_effective)}"` : ''}>`;
			return `<div class="form-group col-md-4"><label class="small mb-0"><code>${esc(k)}</code></label>${input}<div class="small text-muted">${esc(SETTING_HELP[k] || '')}</div></div>`;
		}).join('');
		const w = info.web;
		main.innerHTML = `
			<h4>Provisioning server</h4>
			<p>Bootstrap URL: <code>${esc(info.bootstrap_url)}</code> · user <code>${esc(s.bootstrap_user)}</code> · password <code>${esc(s.bootstrap_pass)}</code></p>
			<p class="small">Phones: ${w.https && w.https.message ? `<span class="${w.https.ok ? 'text-success' : 'text-danger'}">${esc(w.https.message)}</span>` : '<span class="text-muted">not checked yet</span>'}
			${w.published ? '' : `<br><span class="text-danger">${esc(w.path)} is not published: run <code>${esc(w.command)}</code>.</span>`}
			${w.legacy.present ? `<br><span class="text-danger">The old 0.1 vhost (port ${esc(w.legacy.ports.join(', '))}) is still installed: run <code>${esc(w.command)}</code> as root.</span>` : ''}
			<br><button class="btn btn-default btn-sm" id="op-web-check">Re-check</button> <span id="op-web-check-out"></span>
			System Admin VPN server: ${info.vpn_server ? 'enabled' : 'off'}.</p>
			${(() => {
				const r = info.vpn_rebuild || {};
				const list = (rows) => rows.map((p) => `<li><b>${esc(p.name || p.mac)}</b> (${esc(p.mac)}, ${esc(p.model)}, VPN client ${esc(p.vpn_client)})</li>`).join('');
				const down = (r.not_reconnected || []);
				const downHtml = down.length ? `<div class="alert alert-danger"><b>VPN rebuilt:</b> these phones have their new VPN profile but their tunnel hasn't come back. Most likely System Admin's fail2ban <code>openvpn</code> jail banned their address while they were still trying the old certificate. Unban it in System Admin → Intrusion Detection, or as root: <code>fail2ban-client set openvpn unbanip &lt;address&gt;</code>.<ul class="mb-0">${down.map((p) => `<li><b>${esc(p.name || p.mac)}</b> (${esc(p.mac)}), last seen from ${esc(p.last_ip || '?')}</li>`).join('')}</ul></div>` : '';
				if (down.length && !(r.waiting || []).length) return downHtml;
				if ((r.waiting || []).length) {
					return `<div class="alert alert-danger"><b>The VPN server was rebuilt</b> (new CA). These tunnel-bound phones could not fetch their new VPN profile. Set each one's Auto Provision server URL to <code>${esc(r.waiting[0].repoint_url)}</code>, or Re-arm it and use DHCP option 66 / RPS:<ul class="mb-0">${list(r.waiting)}</ul></div>`;
				}
				const p = r.prepare || {};
				if (p.active) {
					return `<div class="alert ${p.ready ? 'alert-success' : 'alert-info'}"><b>Preparing for a VPN rebuild.</b> ${esc(p.message)}
						<ul class="mb-1">${p.phones.map((x) => `<li><b>${esc(x.name || x.mac)}</b> (${esc(x.mac)}): ${x.ready ? (x.direct ? `ready: provisioning directly from ${esc(x.last_ip)}` : 'ready: has the VPN-off config, tunnel closed') : (x.in_sync ? 'has the VPN-off config, tunnel still open' : `waiting for it to fetch the VPN-off config (last seen from ${esc(x.last_ip || '—')})`)}, ${esc(x.network)} address</li>`).join('')}</ul>
						<button class="btn btn-default btn-sm" id="op-vpn-refresh">Refresh</button> <button class="btn btn-default btn-sm" id="op-vpn-finish">Give the VPN back now</button></div>`;
				}
				if ((r.stranded || []).length) {
					return `<div class="alert alert-warning"><b>Before a full VPN rebuild in System Admin:</b> these phones provision through their VPN tunnel, which a rebuild (new CA) drops, so they would be cut off until repointed by hand.
						Click <b>Prepare for VPN rebuild</b> first: OpenProv turns VPN off for every VPN phone during the rebuild, so they provision directly (LAN, or your external address for remote phones) and none of them trips System Admin's fail2ban by retrying an old certificate, then gives it back once it sees the new CA.<ul class="mb-1">${list(r.stranded)}</ul>
						<button class="btn btn-warning btn-sm" id="op-vpn-prepare">Prepare for VPN rebuild</button></div>`;
				}
				return '';
			})()}
			<div class="form-row">${rows}</div>
			<p class="small text-muted">What the Convergent dashboard may change is on the <a href="#" data-tab="dashboard">Dashboard</a> tab.</p>
			<button class="btn btn-primary" id="op-gs-save">Save settings</button>
			<hr><h4>Phone models</h4>
			<p class="small text-muted">Brands: Yealink. Each model is a JSON file in <code>models/yealink/</code> (see docs/ADDING-MODELS.md); other brands need a brand driver (<code>src/Brand</code>). Unverified models use vendor data and haven't been checked on hardware.</p>
			<table class="table table-bordered table-sm table-striped op-table"><thead><tr><th>Brand</th><th>Model</th><th>Line keys</th><th>Accounts</th><th>Expansion</th><th>Wallpaper</th><th>Verified</th><th>Notes</th></tr></thead>
			<tbody>${(await lookups()).models.map((m) => `<tr><td>${esc(m.brand)}</td><td>${esc(m.id)}</td><td>${m.lineKeys}</td><td>${m.accounts}</td><td>${m.expansion ? `${m.expansion.modules} × ${m.expansion.keysPerModule}` : '—'}</td><td>${m.wallpaper ? `${m.wallpaper.width}×${m.wallpaper.height}` : '—'}</td><td>${m.verified ? '<span class="badge badge-success">yes</span>' : '<span class="text-muted">no</span>'}</td><td class="small">${m.quirks?.vpnBlocksProvisioning ? '<span class="badge badge-warning">VPN: provisions through the tunnel</span> ' : ''}${m.verified ? esc(m.notes || '') : ''}</td></tr>`).join('')}</tbody></table>
			<hr><h4>Export and import</h4>
			<p class="small text-muted">One file with templates, phones (lines and keys), add-on features, uploaded wallpapers and ringtones, and module settings: to keep, or to load into another PBX.
			Settings that describe this PBX (addresses, ports, HTTPS, firewall zones, allowed networks, VPN endpoints) are never included.
			Firmware isn't included here (40-90 MB each): run <code>fwconsole openprov config.export firmware=true path=/root/openprov-export.json</code> for that.
			Importing merges: templates match by name, phones by MAC, features by id and files by content; nothing on this PBX is deleted.</p>
			<div class="form-row align-items-center">
				<div class="col-auto"><button class="btn btn-default" id="op-x-export">Export</button></div>
				<div class="col-auto"><label class="mb-0"><input type="checkbox" id="op-x-secrets"> Include passwords and phone credentials (keep the file safe)</label></div>
			</div>
			<div class="form-row align-items-center mt-2">
				<div class="col-auto"><label class="btn btn-default mb-0">Import a file… <input type="file" id="op-x-file" accept=".json,application/json" hidden></label></div>
				<div class="col-auto"><label class="mb-0"><input type="checkbox" id="op-x-settings" checked> Apply the file's module settings</label></div>
				<div class="col-auto"><label class="mb-0"><input type="checkbox" id="op-x-isecrets"> Also take the file's passwords and phone credentials (replaces this PBX's)</label></div>
			</div>
			<div id="op-x-out" class="mt-2"></div>
			<hr><h4>Import from Endpoint Manager</h4>
			<p class="small text-muted">Copies EPM extension mappings (MAC, extension, VPN client) into OpenProv. EPM model names can be mapped, e.g. <code>{"SIP-T57W":"T87W"}</code> for phones that were set up as a stand-in model.</p>
			<div class="form-row"><div class="col-md-4"><input class="form-control" id="op-epm-map" placeholder='{"SIP-T57W":"T87W"}'></div><div class="col-md-3"><select class="form-control" id="op-epm-tpl">${(await lookups()).templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
			<div class="col-md-5"><button class="btn btn-default" id="op-epm-dry">Preview</button> <button class="btn btn-default" id="op-epm-run">Import</button></div></div>
			<pre class="op-pre mt-2" id="op-epm-out"></pre>`;
		const vpnBtn = (sel, action, ask) => { const b = $(sel); if (b) b.onclick = (e) => (!ask || confirm(ask)) && guard(e.target, async () => { await api(action); settings(); }); };
		vpnBtn('#op-vpn-prepare', 'vpn.rebuild-prepare', 'Turn VPN off for every VPN phone until the VPN is rebuilt? Remote phones then need to reach your external address directly (provisioning and SIP).');
		vpnBtn('#op-vpn-finish', 'vpn.rebuild-finish', 'Give the VPN back to the held phones now?');
		vpnBtn('#op-vpn-refresh', 'vpn.rebuild-check', null);
		$('#op-web-check').onclick = (e) => guard(e.target, async () => {
			const r = await api('web.check');
			$('#op-web-check-out').innerHTML = `<span class="${r.ok ? 'text-success' : 'text-danger'}">${esc(r.message)}</span> <code>${esc(r.url)}</code>`;
		});
		$('#op-gs-save').onclick = (e) => guard(e.target, async () => {
			const vals = {};
			$$('[data-gs]').forEach((el) => (vals[el.dataset.gs] = el.value));
			await api('settings.set', vals);
			say('Settings saved');
			settings();
		});
		const epm = (dryRun) => guard(null, async () => {
			let modelMap = {};
			if ($('#op-epm-map').value.trim()) modelMap = JSON.parse($('#op-epm-map').value);
			const r = await api('import.epm', { dryRun, modelMap, template: $('#op-epm-tpl').value });
			$('#op-epm-out').textContent = JSON.stringify(r, null, 2);
		});
		$('#op-x-export').onclick = (e) => guard(e.target, async () => {
			const doc = await api('config.export', { secrets: $('#op-x-secrets').checked });
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
			a.download = `openprov-export-${new Date().toISOString().slice(0, 10)}${doc.includes.secrets ? '-with-passwords' : ''}.json`;
			a.click();
			URL.revokeObjectURL(a.href);
			say(`Exported ${doc.templates.length} template(s), ${doc.devices.length} phone(s), ${doc.assets.length} file(s)` + (doc.firmware_not_included.length ? ` (firmware not included: ${doc.firmware_not_included.join(', ')})` : ''), 'success');
		});
		const importReport = (r) => {
			const names = (l) => l.length ? `: ${esc(l.join(', '))}` : '';
			const row = (what, x, a = 'created', b = 'updated') => `<li>${what}: ${x[a].length} new${names(x[a])}; ${x[b].length} updated${names(x[b])}</li>`;
			return `<ul class="mb-1">
				${row('Templates', r.templates)}${row('Phones', r.devices)}${row('Add-on features', r.features)}
				<li>Files: ${r.assets.added.length} added${names(r.assets.added)}; ${r.assets.existing.length} already here${r.assets.missing.length ? `; <b>${r.assets.missing.length} missing</b>${names(r.assets.missing)}` : ''}</li>
				<li>Module settings changed: ${r.settings.changed.length ? esc(r.settings.changed.join(', ')) : 'none'}</li></ul>
				${r.warnings.length ? `<div class="alert alert-warning mb-1"><ul class="mb-0">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
				${r.errors.length ? `<div class="alert alert-danger mb-1"><b>${r.dryRun ? 'These would fail' : 'These failed'}:</b><ul class="mb-0">${r.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}`;
		};
		$('#op-x-file').onchange = (e) => guard(null, async () => {
			const file = e.target.files[0];
			e.target.value = '';
			if (!file) return;
			const upload = await uploadFile(file);
			const opts = () => ({ upload, settings: $('#op-x-settings').checked, secrets: $('#op-x-isecrets').checked });
			const preview = async () => {
				const r = await api('config.import', { ...opts(), dryRun: true });
				$('#op-x-out').innerHTML = `<div class="card card-body"><b>${esc(file.name)}: what importing would do</b>${importReport(r)}
					<div><button class="btn btn-primary btn-sm" id="op-x-run">Import</button> <button class="btn btn-default btn-sm" id="op-x-again">Preview again</button> <button class="btn btn-default btn-sm" id="op-x-cancel">Cancel</button></div></div>`;
				$('#op-x-again').onclick = (ev) => guard(ev.target, preview);
				$('#op-x-cancel').onclick = () => { $('#op-x-out').innerHTML = ''; api('upload.discard', { id: upload }).catch(() => {}); };
				$('#op-x-run').onclick = (ev) => confirm('Import this file into OpenProv? Phones that change are updated.') && guard(ev.target, async () => {
					const done = await api('config.import', { ...opts(), dryRun: false });
					delete cache.models;
					$('#op-x-out').innerHTML = `<div class="card card-body"><b>Imported ${esc(file.name)}</b>${importReport(done)}</div>`;
					say('Import finished', done.errors.length ? 'warning' : 'success');
				});
			};
			await preview();
		});
		$('#op-epm-dry').onclick = () => epm(true);
		$('#op-epm-run').onclick = () => confirm('Import these phones into OpenProv?') && epm(false);
	}

	// ---- Dashboard ------------------------------------------------------------
	// What the Convergent dashboard (any GraphQL API caller) may change. Stored
	// as the dashboard_* module settings; enforced by Service::checkRemoteChange.

	/** Mirrors Service::NEVER_FROM_DASHBOARD / dashboardSettable(). */
	const NEVER_FROM_DASHBOARD = ['admin_password', 'user_password', 'vpn', 'prov_network', 'firmware', 'keep_local_changes', 'manage_keys', 'resync_minutes', 'sip_server', 'sip_port', 'sip_transport', 'web_https_only'];
	const dashboardSettable = (x) => ['bool', 'number', 'select', 'text'].includes(x.type) && !x.feature && !x.computed && !NEVER_FROM_DASHBOARD.includes(x.id);
	/** Settings where a wrong value can take a phone offline. */
	const isTechnical = (x) => ['SIP', 'Network'].includes(x.group) || ['ntp1', 'ntp2'].includes(x.id);
	/** The recommended button set (also the module's default). */
	const COMMON_KEYS = ['none', 'line', 'blf', 'speeddial', 'feature', 'feature_dial', 'park', 'park_slot', 'retrieve_park', 'voicemail', 'dnd', 'forward', 'transfer', 'hold', 'conference', 'intercom', 'pickup', 'group_pickup', 'directory', 'call_return', 'keypad_lock'];
	const KEY_GROUPS = [
		['Calls and people', ['none', 'line', 'blf', 'speeddial', 'intercom', 'pickup', 'group_pickup', 'transfer', 'hold', 'conference', 'dtmf', 'prefix']],
		['Features', ['feature', 'feature_dial', 'dnd', 'forward', 'voicemail', 'call_return', 'record', 'keypad_lock', 'directory', 'hotdesk', 'sms']],
		['Parking', ['park', 'park_slot', 'retrieve_park']],
		['Advanced: point a phone at a web or network address', ['url', 'xml', 'xml_group', 'ldap', 'paging_list', 'multicast_paging']],
	];

	async function dashboard() {
		const [s, c, feats] = await Promise.all([api('settings.get'), lookups(), api('features.list')]);
		const csv = (k) => String(s[k] || '').split(',').map((x) => x.trim()).filter(Boolean);
		const allKeys = Object.keys(c.keytypes);
		const keyLabel = (t) => (t === 'none' ? 'Blank button' : c.keytypes[t]?.label || t);
		const settable = c.schema.filter(dashboardSettable);
		const state = {
			on: !!s.dashboard_access,
			rename: !!s.dashboard_rename,
			user: !!s.dashboard_user_details,
			keys: new Set(csv('dashboard_key_types').filter((t) => allKeys.includes(t))),
			settings: new Set(csv('dashboard_settings').filter((id) => settable.some((x) => x.id === id))),
			features: new Set(csv('dashboard_features').filter((id) => feats.some((f) => f.id === id))),
		};
		const sameSet = (a, b) => a.size === b.length && b.every((x) => a.has(x));
		const preset = () => (state.keys.size === 0 ? 'locked' : sameSet(state.keys, COMMON_KEYS.filter((t) => allKeys.includes(t))) ? 'common' : sameSet(state.keys, allKeys) ? 'all' : 'custom');
		let keyMode = preset();

		const check = (name, value, checked, label, help = '') => `<div class="custom-control custom-checkbox mb-2">
				<input type="checkbox" class="custom-control-input" id="opd-${name}-${esc(value)}" data-opd="${name}" value="${esc(value)}" ${checked ? 'checked' : ''}>
				<label class="custom-control-label" for="opd-${name}-${esc(value)}">${label}${help ? `<div class="small text-muted">${help}</div>` : ''}</label></div>`;
		const radio = (name, value, checked, label, help = '') => `<div class="custom-control custom-radio mb-2">
				<input type="radio" class="custom-control-input" name="opd-${name}" id="opd-${name}-${value}" value="${value}" ${checked ? 'checked' : ''}>
				<label class="custom-control-label" for="opd-${name}-${value}"><strong>${label}</strong>${help ? `<div class="small text-muted">${help}</div>` : ''}</label></div>`;
		const short = (h) => esc(String(h || '').split(/(?<=\.)\s/)[0]);

		const settingGroups = (technical) => {
			const groups = {};
			settable.filter((x) => isTechnical(x) === technical).forEach((x) => (groups[x.group] = groups[x.group] || []).push(x));
			return Object.entries(groups).map(([g, list]) => `<div class="col-md-6 col-xl-4 mb-3"><div class="d-flex align-items-baseline mb-1"><strong>${esc(g)}</strong>
				<a href="#" class="small ml-2" data-opd-all="${esc(g)}">all</a><span class="small text-muted mx-1">·</span><a href="#" class="small" data-opd-none="${esc(g)}">none</a></div>
				${list.map((x) => check('settings', x.id, state.settings.has(x.id), esc(x.label), short(x.help))).join('')}</div>`).join('');
		};

		main.innerHTML = `
			<div class="op-dash">
			<p class="mb-3">Choose what people can change from the <strong>Convergent dashboard</strong> on this phone system. Their role in the dashboard still decides <em>who</em> can use each one; this page sets the limit for everyone.</p>
			<div class="alert op-dash-summary" id="opd-summary"></div>

			<div class="card mb-3"><div class="card-body">
				<h5 class="card-title">1. Allow changes from the dashboard?</h5>
				${radio('on', '1', state.on, 'Yes, allow the changes chosen below')}
				${radio('on', '0', !state.on, 'No, the dashboard can only look', 'Nothing below applies while this is off.')}
			</div></div>

			<div id="opd-body">
			<div class="card mb-3"><div class="card-body">
				<h5 class="card-title">2. Names</h5>
				${check('rename', '1', state.rename, '<strong>Rename extensions</strong>', 'The name shown on phones, in caller ID and on voicemail.')}
				${check('user', '1', state.user, '<strong>Edit people\'s details</strong>', 'First name, last name and display name in User Management. Never email: it is the Sangoma app login and where password resets go.')}
			</div></div>

			<div class="card mb-3"><div class="card-body">
				<h5 class="card-title">3. Phone buttons</h5>
				<p class="small text-muted">People change the buttons on a phone from that phone's extension page. Templates can't be changed from the dashboard.</p>
				${radio('keys', 'locked', keyMode === 'locked', 'Locked', 'Buttons can only be changed here, in OpenProv.')}
				${radio('keys', 'common', keyMode === 'common', 'Common buttons (recommended)', 'People (busy lights), speed dials, parking, voicemail, do not disturb, forward, transfer, intercom, pickup and similar.')}
				${radio('keys', 'all', keyMode === 'all', 'Every button type', 'Includes buttons that open web pages or page a multicast address.')}
				${radio('keys', 'custom', keyMode === 'custom', 'Let me choose')}
				<div id="opd-keys-panel" class="row mt-2 ml-3" ${keyMode === 'custom' ? '' : 'hidden'}>
					${KEY_GROUPS.map(([g, types]) => {
						const list = types.filter((t) => allKeys.includes(t));
						return list.length ? `<div class="col-md-6 col-xl-3 mb-2"><strong class="d-block mb-1">${esc(g)}</strong>${list.map((t) => check('keys', t, state.keys.has(t), esc(keyLabel(t)))).join('')}</div>` : '';
					}).join('')}
					${(() => { const rest = allKeys.filter((t) => !KEY_GROUPS.some(([, l]) => l.includes(t))); return rest.length ? `<div class="col-md-6 col-xl-3 mb-2"><strong class="d-block mb-1">Other</strong>${rest.map((t) => check('keys', t, state.keys.has(t), esc(keyLabel(t)))).join('')}</div>` : ''; })()}
				</div>
				<p class="small text-muted mb-0 mt-2">A button of a type not allowed here shows as locked in the dashboard and stays as you set it.</p>
			</div></div>

			<div class="card mb-3"><div class="card-body">
				<h5 class="card-title">4. Add-on features</h5>
				<p class="small text-muted">People can turn these on or off for a phone. What each one does is set on the <a href="#" data-tab="features">Features</a> tab.</p>
				${feats.length ? feats.map((f) => check('features', f.id, state.features.has(f.id), `<strong>${esc(f.name)}</strong>`, esc(f.description))).join('') : '<p class="text-muted mb-0">No add-on features yet.</p>'}
			</div></div>

			<div class="card mb-3"><div class="card-body">
				<h5 class="card-title">5. Phone settings</h5>
				<p class="small text-muted">People can change these for a phone; a phone left alone follows its template. Not ticked = only changeable here.</p>
				<div class="row">${settingGroups(false)}</div>
				<details class="mt-1"><summary><strong>Technical settings</strong> <span class="small text-muted">SIP, network and time servers</span></summary>
					<div class="alert alert-warning small mt-2">A wrong value here can stop a phone registering or reaching the network. Only allow these if the people changing them know what they do.</div>
					<div class="row">${settingGroups(true)}</div>
				</details>
			</div></div>
			</div>

			<div class="card mb-3 bg-light"><div class="card-body small">
				<strong>Never from the dashboard:</strong> templates, assigning phones, provisioning and VPN settings, admin and user passwords, firmware, wallpapers and ringtone files, raw config keys.
			</div></div>

			<button class="btn btn-primary" id="opd-save">Save</button>
			<button class="btn btn-default" id="opd-undo">Undo changes</button>
			</div>`;

		const summary = () => {
			const box = $('#opd-summary');
			$('#opd-body').classList.toggle('op-dim', !state.on);
			if (!state.on) {
				box.className = 'alert alert-secondary op-dash-summary';
				box.innerHTML = '<strong>The dashboard can\'t change anything on this phone system.</strong>';
				return;
			}
			const can = [];
			if (state.rename) can.push('rename extensions');
			if (state.user) can.push('edit people\'s names and email');
			const k = preset();
			if (k === 'common') can.push('change phone buttons (common types)');
			else if (k === 'all') can.push('change phone buttons (every type)');
			else if (k === 'custom') can.push(`change phone buttons (${state.keys.size} type${state.keys.size === 1 ? '' : 's'})`);
			const f = feats.filter((x) => state.features.has(x.id)).map((x) => x.name);
			if (f.length) can.push(`turn ${f.join(', ')} on or off`);
			const st = settable.filter((x) => state.settings.has(x.id));
			if (st.length) can.push(`change ${st.length <= 3 ? st.map((x) => x.label.replace(/\s*\(.*\)$/, '').toLowerCase()).join(', ') : st.length + ' phone settings'}`);
			const tech = st.filter(isTechnical).length;
			box.className = 'alert alert-info op-dash-summary';
			box.innerHTML = can.length
				? `<strong>People with permission in the dashboard can:</strong> ${esc(can.join('; '))}.${tech ? ` <span class="badge badge-warning">${tech} technical setting${tech === 1 ? '' : 's'}</span>` : ''}`
				: '<strong>Changes are on, but nothing is chosen below</strong>, so the dashboard can\'t change anything yet.';
		};

		$$('input[name="opd-on"]').forEach((r) => (r.onchange = () => { state.on = r.value === '1'; summary(); }));
		$$('input[name="opd-keys"]').forEach((r) => (r.onchange = () => {
			keyMode = r.value;
			if (keyMode === 'locked') state.keys = new Set();
			if (keyMode === 'common') state.keys = new Set(COMMON_KEYS.filter((t) => allKeys.includes(t)));
			if (keyMode === 'all') state.keys = new Set(allKeys);
			$("#opd-keys-panel").hidden = keyMode !== 'custom';
			$$('[data-opd="keys"]').forEach((c) => (c.checked = state.keys.has(c.value)));
			summary();
		}));
		$$('[data-opd]').forEach((c) => (c.onchange = () => {
			const k = c.dataset.opd;
			if (k === 'rename') state.rename = c.checked;
			else if (k === 'user') state.user = c.checked;
			else state[k][c.checked ? 'add' : 'delete'](c.value);
			summary();
		}));
		const setGroup = (g, on) => settable.filter((x) => x.group === g).forEach((x) => {
			state.settings[on ? 'add' : 'delete'](x.id);
			const el = $(`[data-opd="settings"][value="${x.id}"]`);
			if (el) el.checked = on;
		});
		$$('[data-opd-all]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); setGroup(a.dataset.opdAll, true); summary(); }));
		$$('[data-opd-none]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); setGroup(a.dataset.opdNone, false); summary(); }));
		$('#opd-undo').onclick = () => dashboard().catch(fail);
		$('#opd-save').onclick = (e) => guard(e.target, async () => {
			await api('settings.set', {
				dashboard_access: state.on ? '1' : '0',
				dashboard_rename: state.rename ? '1' : '0',
				dashboard_user_details: state.user ? '1' : '0',
				dashboard_key_types: allKeys.filter((t) => state.keys.has(t)).join(','),
				dashboard_settings: settable.filter((x) => state.settings.has(x.id)).map((x) => x.id).join(','),
				dashboard_features: feats.filter((f) => state.features.has(f.id)).map((f) => f.id).join(','),
			});
			say('Saved. The dashboard picks this up within 10 minutes; its extension pages ask the phone system each time they load.');
			dashboard();
		});
		summary();
	}

	// ---- boot ----------------------------------------------------------------
	openTab('templates');
})();
