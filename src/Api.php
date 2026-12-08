<?php
namespace FreePBX\modules\Openprov;

/**
 * Named actions with JSON arguments, shared by the GUI (AJAX) and fwconsole.
 * docs/API.md lists every action with examples.
 */
class Api
{
	/** Actions that only read (GraphQL read scope; never checked against the dashboard policy). */
	public const READ_ONLY = [
		'info', 'lookups', 'settings.get', 'models', 'schema', 'keytypes', 'targets', 'extensions', 'phonebooks', 'vpn.clients', 'vpn.expiring', 'vpn.rebuild-check',
		'templates.list', 'template.get', 'devices.list', 'device.get', 'render', 'devices.showing', 'devices.forExtension',
		'assets.list', 'events', 'discovered', 'export.csv', 'web.status', 'web.check',
		'dashboard.policy', 'features.list', 'device.sync', 'ringtones.builtin', 'extension.get',
	];

	/**
	 * $origin: 'cli' (fwconsole, root), 'admin' (the FreePBX GUI) or 'remote'
	 * (GraphQL API tokens, e.g. the Convergent agent). Only the CLI may name
	 * files on the server; remote callers never get secrets (reveal is off).
	 */
	public function __construct(private Service $svc, private string $origin = 'admin')
	{
	}

	public static function actions(): array
	{
		return [
			'info' => 'Module version, web server status and counts',
			'lookups' => 'models, schema, keytypes, targets, extensions, templates, assets, vpn (clients), builtin (ringtones) and phonebooks in one call',
			'settings.get' => '{reveal?: bool}',
			'settings.set' => '{<setting>: value, ...}',
			'models' => '{brand?}',
			'schema' => '{brand?}',
			'keytypes' => '{brand?}',
			'targets' => 'Catalog of extensions and feature codes keys can point at',
			'extensions' => 'PBX extensions with display names',
			'phonebooks' => 'Contact Manager groups the phonebook_1..5 settings can name: [{id, name, type, owner}]',
			'vpn.clients' => 'System Admin OpenVPN clients, with certificate expiry (expires, caExpires: unix time)',
			'vpn.rebuild-prepare' => '{tunnelBoundOnly?: false} hold the VPN off for every VPN phone (or only the tunnel-bound ones) so they provision directly during a full VPN rebuild and do not trip fail2ban; given back when the new CA is seen',
			'vpn.rebuild-finish' => 'give the held phones their VPN back now (rebuild done, or cancel)',
			'vpn.rebuild-check' => 'phones a full VPN rebuild in System Admin would cut off (tunnel-bound), and whether one was detected',
			'vpn.expiring' => '{days?: 30} phones whose VPN certificate or CA expires within days (expired included)',
			'templates.list' => '',
			'template.get' => '{template: id|name}',
			'template.save' => '{id?, name, parent?, description?, settings?, raw?, keys?}',
			'template.copy' => '{template, name}',
			'template.delete' => '{template}',
			'devices.list' => '',
			'device.get' => '{device: id|mac, reveal?}',
			'device.save' => '{id?|mac, model, template?, name?, enabled?, settings?, raw?, lines?, keys?}',
			'device.delete' => '{device}',
			'device.rearm' => '{device, rotate?: bool}',
			'ringtones.builtin' => ' — cached built-in ringtones per model: {model: [names]}',
			'ringtones.fetch' => '{device} — fetch that phone\'s built-in ringtones into the cache',
			'ringtone.audio' => '{ref: asset:<id> | Resource:<name>.wav, model?} — {mime, data (base64)} for listening',
			'keys.prune' => ' — remove keys that only repeat what the template already has (all templates and phones); returns {removed}',
			'features.list' => ' — every add-on feature (built-in and custom) with slot, lines and where it is used',
			'feature.save' => '{id, name, kind: softkey_url|advanced, button_label, url, states[] | requires[], claims{lineKey,softkey}, variables[], lines, remove, globals}',
			'feature.delete' => '{id} — custom features only, and only when no template/phone sets it',
			'extension.get' => '{extension} — name, User Management user (fname/lname/displayname/email) and phones',
			'extension.update' => '{extension, name?, fname?, lname?, displayname?, email?} — rename in place + User Management details; phones update. Apply Config still needed for Asterisk caller ID',
			'dashboard.policy' => ' — what the dashboard may change here (key types, renames, user details, settings, features)',
			'device.sync' => '{device, since?: unix time} — {sync: current|pending|stale|never|error, last_seen, events since}',
			'device.screenshot' => '{device} — the phone\'s current screen as {mime, data (base64), host}',
			'keys.set' => '{scope: template|device, ref, keys: [...], bank?, replace?: bool}',
			'keys.fill' => '{scope, ref, extensions: [..]|"all", start?, bank?, type?}',
			'render' => '{device, reveal?: bool}',
			'resync' => '{devices?: [..], extension?, all?: bool, reboot?: bool}',
			'sync.changed' => '{dryRun?: bool}',
			'devices.showing' => '{extension}',
			'devices.forExtension' => '{extension} — phones with this extension on a line (a user\'s own phones)',
			'assets.list' => '{kind?}',
			'asset.add' => '{kind, name, path (CLI only) | base64 | upload (id from upload.chunk)}',
			'upload.chunk' => '(GUI) raw body = the next piece of a file; query id=<hex>&offset=<bytes so far>',
			'upload.discard' => '{id} (GUI) delete an upload that won\'t be used (e.g. a cancelled import preview)',
			'asset.delete' => '{id}',
			'events' => '{limit?, mac?}',
			'discovered' => '{days?}',
			'adopt' => '{mac, model, extension?, template?}',
			'export.csv' => '',
			'import.csv' => '{csv}',
			'config.export' => '{secrets?: false, firmware?: false, path? (CLI: write the file there)} — templates, phones, keys, features, files and module settings as one JSON document (docs/API.md)',
			'config.import' => '{data (the export, object or JSON text) | upload (GUI) | path (CLI), dryRun?: true, settings?: true, secrets?: false} — merge an export into this PBX; dryRun reports what would change',
			'import.epm' => '{dryRun?: bool (default true), template?, modelMap?: {"SIP-T57W": "T87W"}}',
			'web.status' => '',
			'web.check' => '',
		];
	}

	public function call(string $action, array $a, array $files = [])
	{
		$out = $this->dispatch($action, $a, $files);
		return $this->origin === 'remote' ? self::scrub($out) : $out;
	}

	/**
	 * Remote callers never see stored passwords: settings and raw keys named
	 * like a password (a template's admin_password, a raw
	 * static.security.user_password, ...) are masked wherever they appear.
	 */
	public static function scrub($v, string $key = '')
	{
		if (is_array($v)) {
			foreach ($v as $k => $x) {
				$v[$k] = self::scrub($x, (string) $k);
			}
			return $v;
		}
		if (is_string($v) && $v !== '' && preg_match('/pass(word|wd)?$|secret/i', $key)) {
			return '********';
		}
		return $v;
	}

	private function dispatch(string $action, array $a, array $files)
	{
		if ($this->origin !== 'cli') {
			unset($a['path']);
		}
		if ($this->origin === 'remote') {
			unset($a['reveal']);
			if (!in_array($action, self::READ_ONLY, true)) {
				$a = $this->svc->checkRemoteChange($action, $a); // throws when not allowed
			}
		}
		$s = $this->svc;
		$need = function (string $k) use ($a) {
			if (!isset($a[$k]) || $a[$k] === '') {
				throw new \InvalidArgumentException("Missing argument '$k'");
			}
			return $a[$k];
		};
		$bool = fn(string $k, bool $d = false) => isset($a[$k]) ? filter_var($a[$k], FILTER_VALIDATE_BOOLEAN) : $d;

		switch ($action) {
			case 'info': return $s->info();
			case 'lookups': return $s->lookups();
			case 'settings.get': return $s->getSettings($bool('reveal'));
			case 'settings.set': return $s->setSettings($a);
			case 'models': return $s->models($a['brand'] ?? null);
			case 'schema': return $s->schema($a['brand'] ?? 'yealink');
			case 'keytypes': return $s->keyTypes($a['brand'] ?? 'yealink');
			case 'targets': return $s->keyTargets();
			case 'extensions': return $s->extensions();
			case 'phonebooks': return $s->phonebooks();
			case 'vpn.clients': return $s->vpnClients();
			case 'vpn.rebuild-check': return $s->vpnRebuildCheck();
			case 'vpn.rebuild-prepare': return $s->vpnRebuildPrepare($bool('tunnelBoundOnly'));
			case 'vpn.rebuild-finish': return $s->vpnRebuildFinish();
			case 'vpn.expiring': return $s->vpnExpiring((int) ($a['days'] ?? 30));
			case 'templates.list': return $s->listTemplates();
			case 'template.get': return $s->getTemplate($need('template'));
			case 'template.save': return $s->saveTemplate($a);
			case 'template.copy': return $s->copyTemplate($need('template'), (string) $need('name'));
			case 'template.delete': return $s->deleteTemplate($need('template'));
			case 'devices.list': return $s->listDevices();
			case 'device.get': return $s->getDevice($need('device'), $bool('reveal'));
			case 'device.save': return $s->saveDevice($a);
			case 'device.delete': return $s->deleteDevice($need('device'));
			case 'device.rearm': return $s->rearmDevice($need('device'), $bool('rotate', true));
			case 'device.screenshot': return $s->screenshot($need('device'));
			case 'keys.prune': return ['removed' => $s->pruneRedundantKeys()];
			case 'features.list': return $s->listFeatures();
			case 'feature.save': return $s->saveFeature($a);
			case 'feature.delete': return $s->deleteFeature((string) $need('id'));
			case 'dashboard.policy': return $s->dashboardPolicy();
			case 'extension.get': return $s->extensionInfo((string) $need('extension'));
			case 'extension.update': return $s->updateExtension($a);
			case 'device.sync': return $s->deviceSync($need('device'), (int) ($a['since'] ?? 0));
			case 'ringtones.builtin': return (object) $s->builtinRingtones();
			case 'ringtones.fetch': return $s->fetchBuiltinRingtones($need('device'));
			case 'ringtone.audio': return $s->ringtoneAudio((string) $need('ref'), isset($a['model']) ? (string) $a['model'] : null);
			case 'keys.set':
				return $s->setKeys((string) $need('scope'), $need('ref'), (array) ($a['keys'] ?? []), $a['bank'] ?? null, $bool('replace', true));
			case 'keys.fill':
				return $s->fillBlf((string) $need('scope'), $need('ref'), $a['extensions'] ?? 'all', (int) ($a['start'] ?? 1), (string) ($a['bank'] ?? 'line'), (string) ($a['type'] ?? 'blf'));
			case 'render': return $s->render($need('device'), !$bool('reveal'));
			case 'resync':
				if ($bool('all')) {
					return $s->resync('all', $bool('reboot'));
				}
				if (!empty($a['extension'])) {
					return $s->resync(['extension' => (string) $a['extension']], $bool('reboot'));
				}
				return $s->resync((array) $need('devices'), $bool('reboot'));
			case 'sync.changed': return $s->syncChanged($bool('dryRun'));
			case 'devices.showing': return array_map(fn($d) => ['id' => $d['id'], 'mac' => $d['mac'], 'name' => $d['name']], $s->devicesShowing((string) $need('extension')));
			case 'devices.forExtension': return $s->devicesForExtension((string) $need('extension'));
			case 'assets.list': return $s->listAssets($a['kind'] ?? null);
			case 'upload.discard': return $s->discardUpload((string) $need('id'));
			case 'upload.chunk': return $s->uploadChunk((string) $need('id'), (int) ($a['offset'] ?? -1), (string) ($a['_raw'] ?? ''));
			case 'asset.add':
				if (isset($a['upload'])) {
					return $s->addAsset((string) $need('kind'), (string) $need('name'), ['upload' => (string) $a['upload']], $a);
				}
				if (isset($files['file']['tmp_name']) && is_uploaded_file($files['file']['tmp_name'])) {
					return $s->addAsset((string) $need('kind'), (string) ($a['name'] ?? $files['file']['name']), $files['file']['tmp_name'], $a);
				}
				if (isset($a['base64'])) {
					return $s->addAsset((string) $need('kind'), (string) $need('name'), ['base64' => $a['base64']], $a);
				}
				return $s->addAsset((string) $need('kind'), (string) ($a['name'] ?? basename((string) $need('path'))), (string) $need('path'), $a);
			case 'asset.delete': return $s->deleteAsset((int) $need('id'));
			case 'events': return $s->events((int) ($a['limit'] ?? 200), $a['mac'] ?? null);
			case 'discovered': return $s->discovered((int) ($a['days'] ?? 7));
			case 'adopt': return $s->adopt((string) $need('mac'), (string) $need('model'), $a['extension'] ?? null, $a['template'] ?? null);
			case 'export.csv': return $s->exportDevicesCsv();
			case 'import.csv': return $s->importDevicesCsv((string) $need('csv'));
			case 'config.export':
				$doc = $s->exportConfig(['secrets' => $bool('secrets'), 'firmware' => $bool('firmware')]);
				if (isset($a['path'])) { // CLI only (dispatch drops path for others)
					$json = json_encode($doc, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
					$old = umask(0077); // may hold credentials
					$ok = @file_put_contents((string) $a['path'], $json);
					umask($old);
					if ($ok === false) {
						throw new \InvalidArgumentException("Cannot write {$a['path']}");
					}
					return ['written' => (string) $a['path'], 'bytes' => strlen($json), 'templates' => count($doc['templates']), 'devices' => count($doc['devices']), 'assets' => count($doc['assets']), 'includes' => $doc['includes']];
				}
				return $doc;
			case 'config.import':
				$opts = ['dryRun' => $bool('dryRun', true), 'settings' => $bool('settings', true), 'secrets' => $bool('secrets')];
				if (isset($a['upload'])) {
					return $s->importConfig(['upload' => (string) $a['upload']], $opts);
				}
				if (isset($a['path'])) {
					return $s->importConfig(['path' => (string) $a['path']], $opts);
				}
				return $s->importConfig($need('data'), $opts);
			case 'import.epm': return $s->importEpm($bool('dryRun', true), $a['template'] ?? null, (array) ($a['modelMap'] ?? []));
			case 'web.status': return $s->webStatus();
			case 'web.check': return $s->webCheck();
		}
		throw new \InvalidArgumentException("Unknown action '$action'");
	}
}
