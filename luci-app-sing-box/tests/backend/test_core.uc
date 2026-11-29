'use strict';

/*
 * Unit tests for the luci-app-sing-box backend core.
 *
 * The core module is loaded with all runtime dependencies faked, so this test
 * exercises the real control flow (check -> backup -> atomic write -> restart
 * -> verify) without touching an actual OpenWrt system.
 *
 * Run via tests/run.sh.
 */

import { createMethods } from 'luci_app_sing_box';

const CONFIG_FILE = '/etc/sing-box/config.json';
const BACKUP_FILE = '/etc/sing-box/config.json.bak';
const STAGING_FILE = '/etc/sing-box/config.json.tmp';

let passed = 0;
let failed = 0;
const failures = [];

function ok(cond, msg) {
	if (cond)
		passed++;
	else {
		failed++;
		push(failures, msg);
		print('  FAIL: ' + msg + '\n');
	}
}

function eq(actual, expected, msg) {
	const a = (actual === null || actual === null) ? '' : '' + actual;
	const e = (expected === null || expected === null) ? '' : '' + expected;
	ok(a === e, msg + ' (got "' + a + '", want "' + e + '")');
}

function newEnv() {
	const state = {
		files: {},
		cmds: [],
		exec: function(cmd) { return { code: 0, output: '' }; },
		mkdtempCount: 0,
		sleeps: 0,
		running: false,
		lan_ip: null,
		uci: {}
	};

	const deps = {
		exec: function(cmd, timeout) {
			push(state.cmds, cmd);
			return state.exec(cmd, timeout);
		},

		readfile: function(path) {
			if (state.files[path] === null)
				return null;
			return state.files[path];
		},

		writefile: function(path, content) {
			state.files[path] = '' + content;
			return true;
		},

		rename: function(from, to) {
			if (state.files[from] === null)
				return false;
			state.files[to] = state.files[from];
			delete state.files[from];
			return true;
		},

		unlink: function(path) {
			delete state.files[path];
		},

		rmdir: function(path) {
			const prefix = path + '/';
			for (let p in state.files)
				if (substr(p, 0, length(prefix)) === prefix)
					delete state.files[p];
			delete state.files[path];
		},

		access: function(path) {
			return state.files[path] !== null;
		},

		mkdtemp: function(prefix) {
			state.mkdtempCount++;
			return '/tmp/' + prefix + '-' + state.mkdtempCount;
		},

		svc_running: function(name) {
			return state.running;
		},

		lan_ip: function() {
			return state.lan_ip;
		},

		uci_get: function(section, option) {
			const key = section + '.' + option;
			return (state.uci[key] === null) ? null : state.uci[key];
		},

		sleep: function(ms) {
			state.sleeps++;
		}
	};

	return { deps: deps, state: state };
}

function tempPathFrom(cmd, kind) {
	const re = (kind === 'format') ? /format -w -c '([^']+)'/ : /check -c '([^']+)'/;
	const m = match(cmd, re);
	return m ? m[1] : null;
}

/* ------------------------------------------------------------------ */

const tests = [];

function test(name, fn) {
	push(tests, { name: name, fn: fn });
}

/* --- status ------------------------------------------------------- */

test('status: parses version, running and enabled', function() {
	const env = newEnv();
	env.state.exec = function(cmd) {
		if (match(cmd, /\/usr\/bin\/sing-box version/))
			return { code: 0, output: 'sing-box version 1.9.3\n\nEnvironment: x\n' };
		return { code: 0, output: '' };
	};
	env.state.running = true;
	env.state.uci['main.enabled'] = '1';

	const r = createMethods(env.deps).status.call();
	eq(r.ok, true, 'status.ok');
	eq(r.version, '1.9.3', 'status.version');
	eq(r.running, true, 'status.running');
	eq(r.enabled, true, 'status.enabled');
});

test('status: version command failure is reported but status stays usable', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: 127, output: 'not found' }; };
	env.state.uci['main.enabled'] = '0';

	const r = createMethods(env.deps).status.call();
	eq(r.ok, true, 'status.ok still true');
	eq(r.version, null, 'status.version null');
	eq(r.version_error, 'not_found', 'status.version_error');
	eq(r.running, false, 'status.running false');
	eq(r.enabled, false, 'status.enabled false');
});

test('status: exposes api listen_port and lan ip for the panel button', function() {
	const env = newEnv();
	env.state.exec = function(cmd) {
		if (match(cmd, /\/usr\/bin\/sing-box version/))
			return { code: 0, output: 'sing-box version 1.9.3\n' };
		return { code: 0, output: '' };
	};
	env.state.running = true;
	env.state.lan_ip = '192.168.8.1';
	env.state.files[CONFIG_FILE] = '{"services":[{"type":"api","listen":"0.0.0.0","listen_port":9090}]}';

	const r = createMethods(env.deps).status.call();
	eq(r.panel_port, 9090, 'status.panel_port');
	eq(r.lan_ip, '192.168.8.1', 'status.lan_ip');
});

test('status: panel port is null without an api service', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: 0, output: '' }; };
	env.state.files[CONFIG_FILE] = '{"services":[{"type":"derp","listen_port":6666}]}';

	const r = createMethods(env.deps).status.call();
	eq(r.panel_port, null, 'status.panel_port null');
});

test('status: panel port accepts string ports and ignores invalid json', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: 0, output: '' }; };
	env.state.files[CONFIG_FILE] = '{"services":[{"type":"api","listen_port":"9091"}]}';
	eq(createMethods(env.deps).status.call().panel_port, 9091, 'string port accepted');

	env.state.files[CONFIG_FILE] = '{bad json';
	eq(createMethods(env.deps).status.call().panel_port, null, 'invalid json yields null');
});

test('status: lan ip is null when unavailable', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: 0, output: '' }; };

	const r = createMethods(env.deps).status.call();
	eq(r.lan_ip, null, 'status.lan_ip null');
});

/* --- apply -------------------------------------------------------- */

test('apply: enabled=1 enables autostart and starts the service', function() {
	const env = newEnv();
	env.state.uci['main.enabled'] = '1';
	env.state.running = false;
	env.state.exec = function(cmd) {
		if (index(cmd, 'start') >= 0)
			env.state.running = true;
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).apply.call();
	eq(r.ok, true, 'apply.ok');
	eq(r.enabled, true, 'apply.enabled');
	eq(r.running, true, 'apply.running');
	eq(index(env.state.cmds, '/etc/init.d/sing-box enable') >= 0, true, 'init enable called');
	eq(index(env.state.cmds, '/etc/init.d/sing-box start') >= 0, true, 'init start called');
});

test('apply: enabled=0 disables autostart and stops the service', function() {
	const env = newEnv();
	env.state.uci['main.enabled'] = '0';
	env.state.running = true;
	env.state.exec = function(cmd) {
		if (index(cmd, 'stop') >= 0)
			env.state.running = false;
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).apply.call();
	eq(r.ok, true, 'apply.ok');
	eq(r.enabled, false, 'apply.enabled false');
	eq(r.running, false, 'apply.running false');
	eq(index(env.state.cmds, '/etc/init.d/sing-box stop') >= 0, true, 'init stop called');
	eq(index(env.state.cmds, '/etc/init.d/sing-box disable') >= 0, true, 'init disable called');
});

test('apply: service not running after start probes and returns FATAL lines', function() {
	const env = newEnv();
	env.state.uci['main.enabled'] = '1';
	env.state.running = false;
	env.state.files[CONFIG_FILE] = '{}';
	env.state.exec = function(cmd) {
		if (index(cmd, ' run -c ') >= 0)
			return { code: 124, output: 'INFO starting\nFATAL[0000] decode config: bad\nINFO bye\n' };
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).apply.call();
	eq(r.ok, false, 'apply.ok false');
	eq(r.error, 'start_failed', 'apply.error');
	eq(r.running, false, 'apply.running false');
	eq(r.output, 'FATAL[0000] decode config: bad', 'apply.output keeps only FATAL lines');
	ok(env.state.sleeps > 0, 'waited for service');

	let probe = '';
	for (let c in env.state.cmds)
		if (index(c, ' run -c ') >= 0)
			probe = c;
	ok(index(probe, '-D ') >= 0 && index(probe, '/usr/share/sing-box') >= 0, 'probe passes -D');
});

test('apply: start command failure also probes for FATAL', function() {
	const env = newEnv();
	env.state.uci['main.enabled'] = '1';
	env.state.running = false;
	env.state.files[CONFIG_FILE] = '{}';
	env.state.exec = function(cmd) {
		if (index(cmd, ' run -c ') >= 0)
			return { code: 1, output: 'FATAL[0000] listen tcp: bind: address already in use\n' };
		if (index(cmd, ' start') >= 0)
			return { code: 1, output: 'start failed' };
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).apply.call();
	eq(r.ok, false, 'apply.ok false');
	eq(r.error, 'start_failed', 'apply.error');
	eq(r.output, 'FATAL[0000] listen tcp: bind: address already in use', 'apply.output FATAL');
});

test('apply: init command failure is classified', function() {
	const env = newEnv();
	env.state.uci['main.enabled'] = '1';
	env.state.exec = function() { return { code: 126, output: 'permission denied' }; };

	const r = createMethods(env.deps).apply.call();
	eq(r.ok, false, 'apply.ok false');
	eq(r.error, 'permission', 'apply.error permission');
});

/* --- start / stop / restart -------------------------------------- */

test('start/stop/restart: invoke init script', function() {
	const env = newEnv();
	env.state.running = true;
	const methods = createMethods(env.deps);

	eq(methods.start.call().ok, true, 'start ok');
	eq(methods.stop.call().ok, true, 'stop ok');
	eq(methods.restart.call().ok, true, 'restart ok');
	eq(index(env.state.cmds, '/etc/init.d/sing-box start') >= 0, true, 'start cmd');
	eq(index(env.state.cmds, '/etc/init.d/sing-box stop') >= 0, true, 'stop cmd');
	eq(index(env.state.cmds, '/etc/init.d/sing-box restart') >= 0, true, 'restart cmd');
});

test('restart: timeout is classified as timeout', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: -9, output: '' }; };

	const r = createMethods(env.deps).restart.call();
	eq(r.ok, false, 'restart.ok false');
	eq(r.error, 'timeout', 'restart.error timeout');
});

test('restart: not running after restart probes and returns FATAL lines', function() {
	const env = newEnv();
	env.state.running = false;
	env.state.files[CONFIG_FILE] = '{}';
	env.state.exec = function(cmd) {
		if (index(cmd, ' run -c ') >= 0)
			return { code: 1, output: 'FATAL[0000] configure tun: operation not permitted\n' };
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).restart.call();
	eq(r.ok, false, 'restart.ok false');
	eq(r.error, 'start_failed', 'restart.error');
	eq(r.output, 'FATAL[0000] configure tun: operation not permitted', 'restart.output FATAL');
	ok(env.state.sleeps > 0, 'waited for service');
});

test('restart: command failure surfaces FATAL lines', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = '{}';
	env.state.exec = function(cmd) {
		if (index(cmd, ' run -c ') >= 0)
			return { code: 1, output: 'FATAL[0000] decode config: bad\n' };
		return { code: 1, output: 'restart failed' };
	};

	const r = createMethods(env.deps).restart.call();
	eq(r.ok, false, 'restart.ok false');
	eq(r.error, 'start_failed', 'restart.error');
	eq(r.output, 'FATAL[0000] decode config: bad', 'restart.output FATAL');
});

/* --- read_config -------------------------------------------------- */

test('read_config: returns file content', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = '{ "log": {} }';

	const r = createMethods(env.deps).read_config.call();
	eq(r.ok, true, 'read_config.ok');
	eq(r.content, '{ "log": {} }', 'read_config.content');
});

test('read_config: missing file is not_found', function() {
	const env = newEnv();

	const r = createMethods(env.deps).read_config.call();
	eq(r.ok, false, 'read_config.ok false');
	eq(r.error, 'not_found', 'read_config.error');
});

/* --- invalid input ------------------------------------------------ */

test('format/save: non-string input is invalid_input', function() {
	const env = newEnv();

	eq(createMethods(env.deps).format.call({ args: {} }).error, 'invalid_input', 'format invalid_input');
	eq(createMethods(env.deps).save.call({ args: {} }).error, 'invalid_input', 'save invalid_input');
});

/* --- format ------------------------------------------------------- */

test('format: returns formatted content and never touches live config', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = 'OLD';
	env.state.exec = function(cmd) {
		const p = tempPathFrom(cmd, 'format');
		env.state.files[p] = '{\n  "log": {}\n}';
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).format.call({ args: { content: '{"log":{}}' } });
	eq(r.ok, true, 'format.ok');
	eq(r.content, '{\n  "log": {}\n}', 'format.content');
	eq(env.state.files[CONFIG_FILE], 'OLD', 'live config untouched');
});

test('format: parse failure is check_failed and output preserved', function() {
	const env = newEnv();
	env.state.exec = function() { return { code: 1, output: 'bad config' }; };

	const r = createMethods(env.deps).format.call({ args: { content: '{bad' } });
	eq(r.ok, false, 'format.ok false');
	eq(r.error, 'check_failed', 'format.error');
	eq(r.output, 'bad config', 'format.output');
});

/* --- save --------------------------------------------------------- */

test('save: validates, backs up and writes without restarting', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = 'OLD';
	env.state.exec = function(cmd) {
		if (index(cmd, 'check -c') >= 0)
			return { code: 0, output: 'check ok' };
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).save.call({ args: { content: 'NEW' } });
	eq(r.ok, true, 'save.ok');
	eq(r.check_output, 'check ok', 'save.check_output');
	eq(env.state.files[BACKUP_FILE], 'OLD', 'save backs up current file');
	eq(env.state.files[CONFIG_FILE], 'NEW', 'save writes live config');
	eq(index(env.state.cmds, '/etc/init.d/sing-box restart'), -1, 'save does not restart');
});

test('save: check failure must not write or restart', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = 'OLD';
	env.state.exec = function(cmd) {
		if (index(cmd, 'check -c') >= 0)
			return { code: 1, output: 'bad' };
		return { code: 0, output: '' };
	};

	const r = createMethods(env.deps).save.call({ args: { content: 'BAD' } });
	eq(r.ok, false, 'save.ok false');
	eq(r.error, 'check_failed', 'save.error');
	eq(env.state.files[CONFIG_FILE], 'OLD', 'live config unchanged');
	eq(env.state.files[BACKUP_FILE], null, 'no backup created');
});

/* --- restore_backup ---------------------------------------------- */

test('restore_backup: missing backup is not_found', function() {
	const env = newEnv();

	const r = createMethods(env.deps).restore_backup.call();
	eq(r.ok, false, 'restore.ok false');
	eq(r.error, 'not_found', 'restore.error');
});

test('restore_backup: writes backup back without restarting', function() {
	const env = newEnv();
	env.state.files[CONFIG_FILE] = 'CURRENT';
	env.state.files[BACKUP_FILE] = 'BACKUP';
	env.state.exec = function(cmd) {
		const p = tempPathFrom(cmd);
		if (p && env.state.files[p] === null)
			env.state.files[p] = 'BACKUP';
		return { code: 0, output: 'ok' };
	};

	const r = createMethods(env.deps).restore_backup.call();
	eq(r.ok, true, 'restore.ok');
	eq(env.state.files[CONFIG_FILE], 'BACKUP', 'config restored from backup');
	eq(env.state.files[BACKUP_FILE], 'CURRENT', 'current file kept as new backup');
	eq(index(env.state.cmds, '/etc/init.d/sing-box restart'), -1, 'restore does not restart');
});

/* ------------------------------------------------------------------ */

let current = '';

for (let t in tests) {
	current = t.name;
	print('· ' + t.name + '\n');
	try {
		t.fn();
	}
	catch (e) {
		failed++;
		push(failures, t.name + ': exception: ' + e);
		print('  EXCEPTION: ' + e + '\n');
	}
}

print('\n' + passed + ' passed, ' + failed + ' failed\n');

if (failed > 0)
	exit(1);

exit(0);
