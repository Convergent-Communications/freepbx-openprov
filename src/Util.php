<?php
namespace FreePBX\modules\Openprov;

/** Small helpers with no FreePBX dependencies (unit-testable). */
final class Util
{
	/** Normalise a MAC to 12 lowercase hex chars, or null if invalid. */
	public static function mac(?string $mac): ?string
	{
		if ($mac === null) {
			return null;
		}
		$m = strtolower(preg_replace('/[^0-9A-Fa-f]/', '', $mac));
		return strlen($m) === 12 ? $m : null;
	}

	/** Pretty MAC (aa:bb:cc:dd:ee:ff). */
	public static function macPretty(string $mac): string
	{
		return implode(':', str_split(self::mac($mac) ?? $mac, 2));
	}

	public static function jsonDecode(?string $json, array $default = []): array
	{
		if ($json === null || $json === '') {
			return $default;
		}
		$v = json_decode($json, true);
		return is_array($v) ? $v : $default;
	}

	public static function jsonEncode($v): string
	{
		return json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
	}

	/** Random URL-safe secret. */
	public static function secret(int $bytes = 18): string
	{
		return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', 'AZ'), '=');
	}

	/** Random numeric password (many phones only accept digits in some fields). */
	public static function digits(int $len = 10): string
	{
		$s = '';
		for ($i = 0; $i < $len; $i++) {
			$s .= (string) random_int(0, 9);
		}
		return $s;
	}

	/**
	 * Parse "key = value" lines (Yealink cfg / raw-key editor) into an ordered map.
	 * Lines starting with # or ; are comments. Later duplicates win.
	 */
	public static function parseKv(string $text): array
	{
		$out = [];
		foreach (preg_split('/\r\n|\r|\n/', $text) as $line) {
			$line = trim($line);
			if ($line === '' || $line[0] === '#' || $line[0] === ';') {
				continue;
			}
			$pos = strpos($line, '=');
			if ($pos === false) {
				continue;
			}
			$k = trim(substr($line, 0, $pos));
			if ($k === '' || !preg_match('/^[A-Za-z0-9_.\-\[\]]+$/', $k)) {
				continue;
			}
			// A repeated key is kept as "key#2", "key#3"…: Yealink acts on every
			// line (e.g. several ringtone.url downloads); format() strips the suffix.
			$key = $k;
			for ($n = 2; array_key_exists($key, $out); $n++) {
				$key = "$k#$n";
			}
			$out[$key] = trim(substr($line, $pos + 1));
		}
		return $out;
	}

	/** Render a map back to "key = value" lines. */
	public static function formatKv(array $kv): string
	{
		$s = '';
		foreach ($kv as $k => $v) {
			$s .= $k . ' = ' . self::cfgValue((string) $v) . "\n";
		}
		return $s;
	}

	/** Values cannot contain newlines in a cfg file. */
	public static function cfgValue(string $v): string
	{
		return str_replace(["\r", "\n"], ' ', $v);
	}

	/**
	 * Text a phone's XML parser accepts: valid UTF-8 (bad bytes replaced),
	 * no control characters (XML 1.0 forbids most; one bad character makes
	 * the phone reject the whole file), whitespace runs collapsed, at most
	 * $max characters.
	 */
	public static function xmlText(string $s, int $max = 99): string
	{
		$s = mb_scrub($s, 'UTF-8');
		$s = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s) ?? '';
		$s = trim(preg_replace('/\s+/u', ' ', $s) ?? '');
		return mb_substr($s, 0, $max, 'UTF-8');
	}

	/**
	 * Expand a label format. {name} {first} {last}: the extension's display
	 * name; {user_name} {user_first} {user_last}: User Management's display /
	 * first / last name (falling back to the extension's); {ext}: the number.
	 */
	public static function label(string $format, string $ext, array $parts): string
	{
		$v = fn(string $k) => trim((string) ($parts[$k] ?? ''));
		$name = $v('name');
		$words = preg_split('/\s+/', $name) ?: [];
		$first = $v('first') !== '' ? $v('first') : ($words[0] ?? '');
		$last = $v('last') !== '' ? $v('last') : (count($words) > 1 ? end($words) : '');
		$uName = $v('user_name') !== '' ? $v('user_name') : $name;
		$uFirst = $v('user_first') !== '' ? $v('user_first') : $first;
		$uLast = $v('user_last') !== '' ? $v('user_last') : $last;
		$out = strtr($format, [
			'{name}' => $name !== '' ? $name : $ext,
			'{first}' => $first !== '' ? $first : $ext,
			'{last}' => $last !== '' ? $last : ($first !== '' ? $first : $ext),
			'{user_name}' => $uName !== '' ? $uName : $ext,
			'{user_first}' => $uFirst !== '' ? $uFirst : $ext,
			'{user_last}' => $uLast !== '' ? $uLast : ($uFirst !== '' ? $uFirst : $ext),
			'{ext}' => $ext,
		]);
		return trim(preg_replace('/\s+/', ' ', $out));
	}

	/**
	 * 0.4 and earlier: setting name_source = 'user' made {name}/{first}/{last}
	 * mean the User Management names. Those are now {user_*} tokens.
	 */
	public static function userNameFormat(string $format): string
	{
		return strtr($format, ['{name}' => '{user_name}', '{first}' => '{user_first}', '{last}' => '{user_last}']);
	}

	/** Constant-time string compare that tolerates empty strings. */
	public static function eq(string $a, string $b): bool
	{
		return $a !== '' && $b !== '' && hash_equals($a, $b);
	}

	/** Is $ip inside any CIDR in $list (IPv4 and IPv6)? Empty list = allow. */
	/** Addresses that can't come from the public internet (LAN, VPN, loopback). */
	public const PRIVATE_NETWORKS = [
		'10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16',
		'100.64.0.0/10', // carrier-grade NAT / Tailscale
		'::1/128', 'fc00::/7', 'fe80::/10',
	];

	/** A private (non-internet) source address. IPv4-mapped IPv6 counts as its IPv4. */
	public static function isPrivateIp(string $ip): bool
	{
		if (preg_match('/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i', $ip, $m)) {
			$ip = $m[1];
		}
		return @inet_pton($ip) !== false && self::ipAllowed($ip, self::PRIVATE_NETWORKS);
	}

	public static function ipAllowed(string $ip, array $list): bool
	{
		$list = array_values(array_filter(array_map('trim', $list)));
		if (!$list) {
			return true;
		}
		$bin = @inet_pton($ip);
		if ($bin === false) {
			return false;
		}
		foreach ($list as $cidr) {
			[$net, $bits] = array_pad(explode('/', $cidr, 2), 2, null);
			$nb = @inet_pton($net);
			if ($nb === false || strlen($nb) !== strlen($bin)) {
				continue;
			}
			$bits = $bits === null ? strlen($nb) * 8 : (int) $bits;
			$bytes = intdiv($bits, 8);
			$rem = $bits % 8;
			if (substr($bin, 0, $bytes) !== substr($nb, 0, $bytes)) {
				continue;
			}
			if ($rem === 0) {
				return true;
			}
			$mask = chr((0xFF << (8 - $rem)) & 0xFF);
			if ((ord($bin[$bytes]) & ord($mask)) === (ord($nb[$bytes]) & ord($mask))) {
				return true;
			}
		}
		return false;
	}
}
