'use strict';

/*
 * luci-app-sing-box · backend core
 *
 * This module contains the whole business logic of the LuCI sing-box backend.
 * It has no direct dependency on the OpenWrt runtime: every external effect
 * (command execution, filesystem access, uci, service state, logs) is provided
 * through the `deps` dictionary passed to createMethods().  This keeps the
 * logic unit-testable without an OpenWrt system, while the rpcd plugin
 * (root/usr/share/rpcd/ucode/luci.sing-box) supplies the real implementations.
 */

const SB_BIN = '/usr/bin/sing-box';
const SB_DATA_DIR = '/usr/share/sing-box';
const INITD = '/etc/init.d/sing-box';
const CONFIG_FILE = '/etc/sing-box/config.json';
const BACKUP_FILE = '/etc/sing-box/config.json.bak';
const STAGING_FILE = '/etc/sing-box/config.json.tmp';
const UCI_SECTION = 'main';
const SERVICE_NAME = 'sing-box';

const EXEC_TIMEOUT_MS = 10000;
const RESTART_TIMEOUT_MS = 15000;
const STARTUP_WAIT_MS = 5000;
const STARTUP_POLL_MS = 500;
const PROBE_TIMEOUT_SEC = 5;
const PROBE_TIMEOUT_MS = 7000;

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function shellquote(s) {
	return "'" + replace('' + s, "'", "'\\''") + "'";
}

/*
 * Keep only the lines sing-box itself tagged as FATAL. Runtime startup errors
 * are logged this way, and this is the only output worth surfacing to users.
 */
function fatalLines(text) {
	const s = '' + (text || '');
	let result = '';
	let start = 0;

	for (let i = 0; i <= length(s); i++) {
		if (i === length(s) || substr(s, i, 1) === '\n') {
			const line = substr(s, start, i - start);
			if (index(line, 'FATAL') >= 0)
				result += (length(result) ? '\n' : '') + line;
			start = i + 1;
		}
	}

	return result;
}

/*
 * Run sing-box once in the foreground for a few seconds to capture the FATAL
 * errors procd would otherwise only send to syslog. This is only used after a
 * start/restart already failed, so the real service is not running and the
 * usual port conflicts do not apply.
 */
function probeFatal(deps) {
	if (!deps.access(CONFIG_FILE))
		return '';

	const r = deps.exec(sprintf('timeout %d %s run -c %s -D %s',
		PROBE_TIMEOUT_SEC, SB_BIN, shellquote(CONFIG_FILE), shellquote(SB_DATA_DIR)),
		PROBE_TIMEOUT_MS);

	return fatalLines(r.output);
}

/* Prefer the probed FATAL lines, keeping the command output as a fallback. */
function attachFatal(deps, result) {
	const fatal = probeFatal(deps);

	if (length(fatal))
		result.output = fatal;

	return result;
}

function is_string(v) {
	return type(v) === 'string';
}

function fail(error, msg, output, exitcode) {
	const result = { ok: false, error: error, msg: msg };

	if (output !== null)
		result.output = '' + output;

	if (exitcode !== null)
		result.exitcode = exitcode;

	return result;
}

/*
 * Map a process exit status to the error taxonomy of the technical design.
 * Negative values denote a signal (the ucode system() helper returns -SIGKILL
 * after a timeout), 127/126 are the shell's "command not found"/"not
 * executable" codes.
 */
function classify(exitcode) {
	if (exitcode === null)
		return 'unknown';

	if (exitcode < 0)
		return 'timeout';

	switch (int(exitcode)) {
	case 127:
		return 'not_found';
	case 126:
		return 'permission';
	default:
		return 'unknown';
	}
}

function checkErrorClass(code) {
	const cls = classify(code);
	return (cls === 'not_found' || cls === 'permission' || cls === 'timeout') ? cls : 'check_failed';
}

/*
 * Map a start/restart failure to an error class while keeping the meaningful
 * command level errors (missing/not executable binary, timeout) intact.
 */
function serviceError(code) {
	const cls = classify(code);
	return (cls === 'not_found' || cls === 'permission' || cls === 'timeout') ? cls : 'start_failed';
}

function tempSuffix(dir, name) {
	return dir + '/' + name;
}

/* Run `fn(dir)` with a fresh unique temporary directory, then clean it up. */
function withTempDir(deps, fn) {
	const dir = deps.mkdtemp('sing-box');

	const result = fn(dir);

	deps.rmdir(dir);

	return result;
}

/* ------------------------------------------------------------------ */
/* operations                                                          */
/* ------------------------------------------------------------------ */

function readVersion(deps) {
	const r = deps.exec(sprintf('%s version', SB_BIN), EXEC_TIMEOUT_MS);

	if (r.code !== 0)
		return { version: null, error: classify(r.code), output: r.output };

	const m = match('' + r.output, /sing-box version (\S+)/);
	if (m)
		return { version: m[1] };

	const first = trim('' + r.output);
	return { version: length(first) ? first : null };
}

function readEnabled(deps) {
	let value = null;

	try {
		value = deps.uci_get(UCI_SECTION, 'enabled');
	}
	catch (e) {
		value = null;
	}

	if (value === null)
		return false;

	value = lc(trim('' + value));

	return (value === '1' || value === 'true' || value === 'yes' || value === 'on' || value === 'enabled');
}

/*
 * Extract the API panel port from a sing-box config. The rule mirrors
 * `jq '(.services.[] | select(.type == "api").listen_port)'`: the first
 * service entry of type "api" carrying a valid listen_port wins.
 */
function parsePanelPort(content) {
	let data = null;

	try {
		data = json('' + (content || ''));
	}
	catch (e) {
		return null;
	}

	if (type(data) !== 'object' || type(data.services) !== 'array')
		return null;

	for (let svc in data.services) {
		if (type(svc) !== 'object' || svc.type !== 'api')
			continue;

		const p = svc.listen_port;
		let n = null;

		if (type(p) === 'int')
			n = int(p);
		else if (type(p) === 'string' && match(p, /^[0-9]{1,5}$/))
			n = int(p);

		if (n !== null && n > 0 && n < 65536)
			return n;
	}

	return null;
}

function readPanelPort(deps) {
	if (!deps.access(CONFIG_FILE))
		return null;

	const content = deps.readfile(CONFIG_FILE);

	if (content === null)
		return null;

	return parsePanelPort(content);
}

function readLanIp(deps) {
	if (type(deps.lan_ip) !== 'function')
		return null;

	try {
		const ip = deps.lan_ip();
		return (type(ip) === 'string' && length(ip)) ? ip : null;
	}
	catch (e) {
		return null;
	}
}

function opStatus(deps) {
	const ver = readVersion(deps);

	let running = false;
	try {
		running = deps.svc_running(SERVICE_NAME) ? true : false;
	}
	catch (e) {
		running = false;
	}

	const result = {
		ok: true,
		version: ver.version,
		running: running,
		enabled: readEnabled(deps),
		panel_port: readPanelPort(deps),
		lan_ip: readLanIp(deps)
	};

	if (ver.error)
		result.version_error = ver.error;

	if (ver.output)
		result.version_output = '' + ver.output;

	return result;
}

/* Toggle the init.d autostart symlink only. The UCI `enabled` flag is written
 * by the LuCI form; apply() keeps the symlink and running state in sync. */
function opSetAutostart(deps, on) {
	const action = on ? 'enable' : 'disable';

	const r = deps.exec(sprintf('%s %s', INITD, action), EXEC_TIMEOUT_MS);

	if (r.code !== 0)
		return fail(classify(r.code),
			sprintf('执行 %s %s 失败', INITD, action), r.output, r.code);

	return { ok: true, output: '' + (r.output || '') };
}

function opRunInit(deps, action, timeout) {
	const r = deps.exec(sprintf('%s %s', INITD, action), timeout || EXEC_TIMEOUT_MS);

	if (r.code !== 0)
		return fail(classify(r.code),
			sprintf('执行 %s %s 失败', INITD, action), r.output, r.code);

	return { ok: true, output: '' + (r.output || '') };
}

function opReadConfig(deps) {
	if (!deps.access(CONFIG_FILE))
		return fail('not_found', sprintf('配置文件 %s 不存在', CONFIG_FILE));

	const content = deps.readfile(CONFIG_FILE);

	if (content === null)
		return fail('permission', sprintf('无法读取 %s', CONFIG_FILE));

	return { ok: true, content: '' + content };
}

function opFormat(deps, content) {
	if (!is_string(content))
		return fail('invalid_input', 'content 必须是字符串');

	return withTempDir(deps, function(dir) {
		const path = tempSuffix(dir, 'config.json');
		deps.writefile(path, content);

		const r = deps.exec(sprintf('%s format -w -c %s', SB_BIN, shellquote(path)), EXEC_TIMEOUT_MS);

		if (r.code !== 0) {
			const cls = checkErrorClass(r.code);
			const msg = (cls === 'check_failed') ? '格式化失败，配置无法解析' : 'sing-box 命令不可用';
			return fail(cls, msg, r.output, r.code);
		}

		const formatted = deps.readfile(path);

		if (formatted === null)
			return fail('unknown', '无法读取格式化结果', r.output, r.code);

		return { ok: true, content: '' + formatted, output: '' + (r.output || '') };
	});
}

function waitUntilRunning(deps) {
	let waited = 0;

	if (deps.svc_running(SERVICE_NAME))
		return true;

	while (waited < STARTUP_WAIT_MS) {
		deps.sleep(STARTUP_POLL_MS);
		waited += STARTUP_POLL_MS;

		if (deps.svc_running(SERVICE_NAME))
			return true;
	}

	return false;
}

/*
 * Restart the service and verify that it really came up. If it did not, run a
 * short foreground probe to capture the FATAL lines sing-box logged.
 */
function opRestart(deps) {
	const r = deps.exec(sprintf('%s restart', INITD), RESTART_TIMEOUT_MS);

	if (r.code !== 0) {
		const res = fail(serviceError(r.code), '服务重启失败', r.output, r.code);
		return attachFatal(deps, res);
	}

	const output = '' + (r.output || '');

	if (!waitUntilRunning(deps)) {
		const res = fail('start_failed', '服务未能启动，请检查配置', output, r.code);
		return attachFatal(deps, res);
	}

	return { ok: true, running: true, output: output };
}

/*
 * Read the (already committed) UCI `enabled` flag and make it effective:
 * sync the init.d autostart symlink, then start or stop the service.
 * This is what the standard "Save & Apply" button triggers.
 */
function opApply(deps) {
	const enabled = readEnabled(deps);
	let output = '';

	const ar = opSetAutostart(deps, enabled);

	if (!ar.ok)
		return ar;

	output += ar.output;

	if (enabled) {
		const sr = deps.exec(sprintf('%s start', INITD), EXEC_TIMEOUT_MS);

		if (sr.code !== 0) {
			const res = fail('start_failed', '服务启动失败', sr.output, sr.code);
			res.enabled = true;
			res.running = false;
			return attachFatal(deps, res);
		}

		output += '' + (sr.output || '');

		if (!waitUntilRunning(deps)) {
			const res = fail('start_failed', '服务未能启动，请检查配置', output, sr.code);
			res.enabled = true;
			res.running = false;
			return attachFatal(deps, res);
		}

		return { ok: true, enabled: true, running: true, output: output };
	}

	const sr = deps.exec(sprintf('%s stop', INITD), EXEC_TIMEOUT_MS);

	if (sr.code !== 0) {
		const res = fail(classify(sr.code), '停止服务失败', sr.output, sr.code);
		res.enabled = false;
		res.running = deps.svc_running(SERVICE_NAME) ? true : false;
		return res;
	}

	output += '' + (sr.output || '');

	return { ok: true, enabled: false, running: false, output: output };
}

/*
 * 校验 -> 备份 -> 原子写入（不重启）。
 * check failure is guaranteed to leave the live config untouched.
 */
function writeCheckedConfig(deps, content) {
	return withTempDir(deps, function(dir) {
		const checkPath = tempSuffix(dir, 'config.json');
		deps.writefile(checkPath, content);

		const cr = deps.exec(sprintf('%s check -c %s', SB_BIN, shellquote(checkPath)), EXEC_TIMEOUT_MS);
		const check_output = '' + (cr.output || '');

		if (cr.code !== 0) {
			const cls = checkErrorClass(cr.code);
			const msg = (cls === 'check_failed')
				? '配置检查未通过，未写入'
				: 'sing-box 命令不可用，未写入';

			const res = fail(cls, msg, cr.output, cr.code);
			res.check_output = check_output;
			return res;
		}

		/* 备份现有配置（仅在存在时） */
		if (deps.access(CONFIG_FILE)) {
			const previous = deps.readfile(CONFIG_FILE);

			if (previous !== null)
				deps.writefile(BACKUP_FILE, previous);
		}

		/* 原子写入：临时文件 + rename */
		deps.writefile(STAGING_FILE, content);

		if (!deps.rename(STAGING_FILE, CONFIG_FILE)) {
			deps.unlink(STAGING_FILE);
			return fail('unknown', sprintf('写入 %s 失败', CONFIG_FILE), null, null);
		}

		return { ok: true, check_output: check_output };
	});
}

/* 保存：校验 -> 备份 -> 原子写入（不重启） */
function opSave(deps, content) {
	if (!is_string(content))
		return fail('invalid_input', 'content 必须是字符串');

	return writeCheckedConfig(deps, content);
}

/* 恢复上次备份：校验 -> 备份当前文件 -> 原子写入（不重启） */
function opRestoreBackup(deps) {
	if (!deps.access(BACKUP_FILE))
		return fail('not_found', sprintf('备份 %s 不存在，无可恢复内容', BACKUP_FILE));

	const content = deps.readfile(BACKUP_FILE);

	if (content === null)
		return fail('permission', sprintf('无法读取备份 %s', BACKUP_FILE));

	return writeCheckedConfig(deps, content);
}

/* ------------------------------------------------------------------ */
/* public factory                                                      */
/* ------------------------------------------------------------------ */

export function createMethods(deps) {
	return {
		status: {
			call: function() {
				return opStatus(deps);
			}
		},

		apply: {
			call: function() {
				return opApply(deps);
			}
		},

		start: {
			call: function() {
				return opRunInit(deps, 'start', EXEC_TIMEOUT_MS);
			}
		},

		stop: {
			call: function() {
				return opRunInit(deps, 'stop', EXEC_TIMEOUT_MS);
			}
		},

		restart: {
			call: function() {
				return opRestart(deps);
			}
		},

		read_config: {
			call: function() {
				return opReadConfig(deps);
			}
		},

		format: {
			args: { content: 'string' },
			call: function(req) {
				return opFormat(deps, req.args ? req.args.content : null);
			}
		},

		save: {
			args: { content: 'string' },
			call: function(req) {
				return opSave(deps, req.args ? req.args.content : null);
			}
		},

		restore_backup: {
			call: function() {
				return opRestoreBackup(deps);
			}
		}
	};
}
