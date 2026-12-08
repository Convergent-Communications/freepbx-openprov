<?php
namespace FreePBX\modules\Openprov;

/**
 * Global settings, persisted through FreePBX's kvstore (BMO getConfig/setConfig)
 * or any get/set callables (tests).
 */
class Settings
{
	public const DEFAULTS = [
		'internal_host' => '',          // blank = auto-detect primary IPv4
		'external_host' => '',          // public hostname/IP for remote phones
		'phone_scheme' => 'https',      // scheme written into phone configs
		// How phones reach /openprov over HTTPS (DESIGN.md D3):
		//  auto    - FreePBX's own web server if it serves HTTPS (System Admin
		//            Port Management or Apache's 443), else OpenProv's HTTPS
		//            service (pm2) on service_port
		//  freepbx - FreePBX's web server only
		//  service - OpenProv's HTTPS service only
		'https_mode' => 'auto',
		'https_port' => 0,              // FreePBX's HTTPS port; 0 = detect
		'service_port' => 8449,         // OpenProv's HTTPS service (pm2), when used
		'http_port' => 80,              // FreePBX's HTTP port, used only with phone_scheme http
		'bootstrap_user' => '',         // generated on install
		'bootstrap_pass' => '',
		'allowed_networks' => '',       // newline/comma separated CIDRs; blank = any
		// Ports on which OpenProv answers requests from internet (non-private)
		// addresses, over HTTPS only. Anything else from the internet gets a bare
		// 404, so with 443 closed in the firewall nothing is reachable from
		// outside. Blank = LAN/VPN only. Add a port only when a router forwards
		// the internet's 443 to it.
		'internet_ports' => '443',
		'enforce_ua_mac' => true,       // UA MAC must match the requested MAC
		'auto_adopt' => false,          // create unknown phones on first bootstrap contact
		'auto_adopt_template' => 0,
		'admin_password' => '',         // generated on install
		// Give every phone its own random admin password (derived from
		// device_secret and the MAC) instead of the shared admin_password.
		// A template or phone admin_password still wins.
		'per_device_admin_password' => false,
		'device_secret' => '',          // generated; changing it changes every per-device password
		'user_password' => '',
		'auto_resync' => true,          // update phones when OpenProv settings change (save)
		'resync_on_apply_config' => true, // ...and after FreePBX Apply Config (e.g. a user renamed)
		'event_retention_days' => 30,
		'vpn_external_remote' => '',    // "host port" added after the LAN remote in vpn.cnf
		'default_template_id' => 0,
		// Yealink 185.x ignores check-sync (and its own repeat timer) while
		// OpenVPN is up, so VPN phones are updated by rebooting them through
		// their web API (DESIGN.md D8a). 'reboot' | 'notify' | 'none'.
		'vpn_update_method' => 'auto',
		// ---- What the dashboard (remote API callers) may change ----------
		// Enforced in OpenProv's API for every GraphQL caller; the dashboard's
		// own role permissions apply on top.
		'dashboard_access' => true,      // master switch for changes from the dashboard
		'dashboard_key_types' => 'none,line,blf,speeddial,feature,feature_dial,park,park_slot,retrieve_park,voicemail,dnd,forward,transfer,hold,conference,intercom,pickup,group_pickup,directory,call_return,keypad_lock',
		'dashboard_rename' => true,      // extension display name
		'dashboard_user_details' => true, // User Management first/last/display name, email
		'dashboard_settings' => '',      // phone setting ids the dashboard may set per phone
		'dashboard_features' => '',      // add-on feature ids the dashboard may switch per phone
		// Host VPN phones provision from once their tunnel is up (models whose
		// provisioning is bound to the tunnel, e.g. T87W 185.87.x). Blank = the
		// VPN server's tunnel address (10.8.0.1). Must not be the VPN endpoint IP.
		'vpn_provisioning_host' => '',
		// FreePBX firewall zones OpenProv's HTTPS service port is opened in
		// (custom service). Not used when phones use FreePBX's web server.
		'firewall_zones' => 'internal,other',
		'reboot_only_when_idle' => true,
		'reboot_window' => '',          // "HH:MM-HH:MM" (PBX local time); blank = any time
		// Caller photos (CallerPhotos): FreePBX sends ringing phones a link to the
		// caller's Contact Manager photo, served over the VPN tunnel only.
		'caller_photos' => false,
	];

	/**
	 * Settings of the 0.1.x Apache vhost's certificate (now Certificate
	 * Manager's). Ignored when set, so older API callers keep working.
	 */
	public const RETIRED = ['tls_cert', 'tls_key', 'tls_chain'];

	/** @var callable */
	private $get;
	/** @var callable */
	private $set;

	public function __construct(callable $get, callable $set)
	{
		$this->get = $get;
		$this->set = $set;
	}

	public function get(string $key)
	{
		if (!array_key_exists($key, self::DEFAULTS)) {
			throw new \InvalidArgumentException("Unknown setting '$key'");
		}
		$v = ($this->get)($key);
		if ($v === null || $v === false) {
			return self::DEFAULTS[$key];
		}
		return match (gettype(self::DEFAULTS[$key])) {
			'integer' => (int) $v,
			'boolean' => filter_var($v, FILTER_VALIDATE_BOOLEAN),
			default => (string) $v,
		};
	}

	public function all(): array
	{
		$out = [];
		foreach (array_keys(self::DEFAULTS) as $k) {
			$out[$k] = $this->get($k);
		}
		return $out;
	}

	public function set(string $key, $value): void
	{
		if (in_array($key, self::RETIRED, true)) {
			return;
		}
		if (!array_key_exists($key, self::DEFAULTS)) {
			throw new \InvalidArgumentException("Unknown setting '$key'");
		}
		$type = gettype(self::DEFAULTS[$key]);
		if ($type === 'integer') {
			if (!is_numeric($value)) {
				throw new \InvalidArgumentException("Setting '$key' must be a number");
			}
			$value = (int) $value;
			if ($key === 'http_port' && ($value < 1 || $value > 65535)) {
				throw new \InvalidArgumentException('http_port must be a TCP port (1-65535): the port FreePBX\'s web server listens on');
			}
			if ($key === 'https_port' && ($value < 0 || $value > 65535)) {
				throw new \InvalidArgumentException('https_port must be 0 (detect) or the TCP port FreePBX\'s web server serves HTTPS on');
			}
			if ($key === 'service_port' && ($value < 1025 || $value > 65535)) {
				throw new \InvalidArgumentException('service_port must be 1025-65535 (the service runs as asterisk, which cannot bind lower ports)');
			}
		} elseif ($type === 'boolean') {
			$value = filter_var($value, FILTER_VALIDATE_BOOLEAN) ? '1' : '0';
		} else {
			$value = trim((string) $value);
			if ($key === 'allowed_networks') {
				$value = implode(',', array_filter(array_map('trim', preg_split('/[\s,]+/', $value))));
			}
			// Settings end up in phone configs and shell
			// arguments: no control characters (newlines would inject lines).
			if (preg_match('/[\x00-\x1f\x7f]/', $value)) {
				throw new \InvalidArgumentException("Setting '$key' must be a single line without control characters");
			}
		}
		if (in_array($key, ['internal_host', 'external_host', 'vpn_provisioning_host'], true) && $value !== '' && !preg_match('/^[A-Za-z0-9.:-]+$/', $value)) {
			throw new \InvalidArgumentException("$key must be a host name or IP address");
		}
		if ($key === 'vpn_external_remote' && $value !== '' && !preg_match('/^[A-Za-z0-9.:-]+( \d{1,5})?$/', $value)) {
			throw new \InvalidArgumentException('vpn_external_remote must be "host" or "host port"');
		}
		if ($key === 'vpn_update_method' && !in_array($value, ['auto', 'reboot', 'notify', 'none'], true)) {
			throw new \InvalidArgumentException('vpn_update_method must be auto, reboot, notify or none');
		}
		if ($key === 'https_mode' && !in_array($value, ['auto', 'freepbx', 'service'], true)) {
			throw new \InvalidArgumentException('https_mode must be auto, freepbx or service');
		}
		if ($key === 'internet_ports') {
			$ports = array_values(array_unique(array_filter(array_map('trim', preg_split('/[\s,]+/', $value)), 'strlen')));
			foreach ($ports as $p) {
				if (!ctype_digit($p) || (int) $p < 1 || (int) $p > 65535) {
					throw new \InvalidArgumentException("internet_ports: '$p' is not a TCP port (1-65535); blank = LAN and VPN only");
				}
			}
			$value = implode(',', $ports);
		}
		if ($key === 'firewall_zones') {
			$zones = array_filter(array_map('trim', explode(',', strtolower($value))));
			$bad = array_diff($zones, ['trusted', 'internal', 'other', 'external']);
			if ($bad) {
				throw new \InvalidArgumentException('firewall_zones: unknown zone ' . implode(', ', $bad) . ' (use trusted, internal, other, external)');
			}
			$value = implode(',', $zones);
		}
		if ($key === 'vpn_provisioning_host' && $value !== '' && !preg_match('/^[a-z0-9.-]+$/i', $value)) {
			throw new \InvalidArgumentException('vpn_provisioning_host must be a host name or IP address');
		}
		if ($key === 'reboot_window' && $value !== '' && !preg_match('/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/', $value)) {
			throw new \InvalidArgumentException('reboot_window must look like 01:00-05:00');
		}
		if ($key === 'phone_scheme' && !in_array($value, ['http', 'https'], true)) {
			throw new \InvalidArgumentException('phone_scheme must be http or https');
		}
		if (in_array($key, ['admin_password', 'user_password'], true) && strtolower($value) === 'admin') {
			throw new \InvalidArgumentException("Do not use 'admin': recent Yealink firmware forces a change-password screen");
		}
		($this->set)($key, $value);
	}

	/**
	 * Where phones were last found to reach /openprov (Web::resolve()):
	 * {mode: freepbx|service|http|none, port, ok, message, upstream?, at}.
	 * Internal state, not a setting.
	 */
	public function webState(): array
	{
		return $this->state('web_state');
	}

	public function setWebState(array $state): void
	{
		$this->setState('web_state', $state);
	}

	/** Internal JSON state kept next to the settings (not user-visible settings). */
	public function state(string $key): array
	{
		$v = ($this->get)($key);
		$v = is_string($v) ? json_decode($v, true) : $v;
		return is_array($v) ? $v : [];
	}

	public function setState(string $key, array $state): void
	{
		($this->set)($key, json_encode($state));
	}

	/** Port written into HTTPS phone URLs. */
	public function phonePort(): int
	{
		$state = $this->webState();
		if (!empty($state['port']) && in_array($state['mode'] ?? '', ['freepbx', 'service'], true)) {
			return (int) $state['port'];
		}
		return (int) $this->get('https_port') ?: 443;
	}

	/** Fill generated secrets that are still empty. */
	public function ensureSecrets(): void
	{
		if ($this->get('bootstrap_user') === '') {
			$this->set('bootstrap_user', 'prov' . Util::digits(4));
		}
		if ($this->get('bootstrap_pass') === '') {
			$this->set('bootstrap_pass', Util::secret(18));
		}
		if ($this->get('device_secret') === '') {
			$this->set('device_secret', Util::secret(32));
		}
		if ($this->get('admin_password') === '') {
			$this->set('admin_password', Util::digits(10));
		}
		if ($this->get('user_password') === '') {
			$this->set('user_password', Util::digits(6));
		}
	}

	/** Is $now inside reboot_window (handles windows that cross midnight)? */
	public function inRebootWindow(?int $now = null): bool
	{
		$w = (string) $this->get('reboot_window');
		if ($w === '') {
			return true;
		}
		[$a, $b] = explode('-', $w);
		$toMin = fn($t) => ((int) explode(':', $t)[0]) * 60 + (int) explode(':', $t)[1];
		$n = $toMin(date('H:i', $now ?? time()));
		$s = $toMin($a);
		$e = $toMin($b);
		return $s <= $e ? ($n >= $s && $n < $e) : ($n >= $s || $n < $e);
	}

	/** @return int[] ports that answer internet (non-private) addresses */
	public function internetPorts(): array
	{
		return array_map('intval', array_filter(explode(',', (string) $this->get('internet_ports')), 'strlen'));
	}

	public function allowedNetworks(): array
	{
		return array_values(array_filter(array_map('trim', preg_split('/[\s,]+/', (string) $this->get('allowed_networks')))));
	}

	public function internalHost(): string
	{
		$h = (string) $this->get('internal_host');
		return $h !== '' ? $h : self::detectIp();
	}

	/** Detected once per PHP process: every URL in every phone's config asks for it. */
	private static ?string $detected = null;

	public static function detectIp(): string
	{
		if (self::$detected !== null) {
			return self::$detected;
		}
		$out = @shell_exec("ip -4 route get 1.1.1.1 2>/dev/null");
		if ($out && preg_match('/\bsrc\s+(\d+\.\d+\.\d+\.\d+)/', $out, $m)) {
			return self::$detected = $m[1];
		}
		return self::$detected = gethostbyname(gethostname()) ?: '127.0.0.1';
	}
}
