import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const EXPECTED_METHODS = [
	'status',
	'apply',
	'start',
	'stop',
	'restart',
	'read_config',
	'format',
	'save',
	'restore_backup'
];

let passed = 0;
let failed = 0;

function ok(cond, msg) {
	if (cond) {
		passed++;
	}
	else {
		failed++;
		console.log('  FAIL: ' + msg);
	}
}

function readJson(rel) {
	return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
}

const MENU = 'root/usr/share/luci/menu.d/luci-app-sing-box.json';
const ACL = 'root/usr/share/rpcd/acl.d/luci-app-sing-box.json';

/* --- menu points at existing views ------------------------------- */

{
	const menu = readJson(MENU);
	let viewCount = 0;

	for (const key of Object.keys(menu)) {
		const action = menu[key].action || {};

		if (action.type === 'view') {
			viewCount++;
			const viewFile = path.join(root, 'htdocs', 'luci-static', 'resources', 'view', action.path + '.js');
			ok(fs.existsSync(viewFile), 'menu view exists for ' + action.path);
		}
	}

	ok(viewCount === 1, 'menu defines exactly one view (got ' + viewCount + ')');
}

/* --- acl covers exactly the backend methods ---------------------- */

{
	const acl = readJson(ACL);
	const entry = acl['luci-app-sing-box'];
	ok(entry !== undefined, 'acl group luci-app-sing-box present');

	const allowed = new Set();

	for (const section of [ 'read', 'write' ])
		for (const objectName of Object.keys(entry[section]?.ubus || {}))
			for (const method of entry[section].ubus[objectName])
				allowed.add(method);

	for (const method of EXPECTED_METHODS)
		ok(allowed.has(method), 'acl allows method ' + method);

	for (const method of allowed)
		ok(EXPECTED_METHODS.includes(method), 'acl has no unknown method ' + method);
}

/* --- running frontend files only call known rpc methods ---------- */

{
	for (const view of [ 'overview' ]) {
		const file = path.join(root, 'htdocs', 'luci-static', 'resources', 'view', 'sing-box', view + '.js');
		const src = fs.readFileSync(file, 'utf8');
		const blockRe = /rpc\.declare\(\{([\s\S]*?)\}\)/g;
		let b;
		let seen = 0;

		while ((b = blockRe.exec(src)) !== null) {
			const objectM = b[1].match(/object:\s*'([^']+)'/);
			const methodM = b[1].match(/method:\s*'([a-z_]+)'/);

			if (!objectM || !methodM)
				continue;

			seen++;
			const object = objectM[1], method = methodM[1];

			if (object === 'luci.sing-box')
				ok(EXPECTED_METHODS.includes(method), view + '.js calls known method ' + method);
			else
				ok(false, view + '.js uses unexpected rpc object ' + object);
		}

		ok(seen > 0, view + '.js declares at least one rpc method');
	}
}

/* --- merged view keeps the agreed UX/theme contract -------------- */

{
	const src = fs.readFileSync(path.join(root, 'htdocs', 'luci-static', 'resources', 'view', 'sing-box', 'overview.js'), 'utf8');

	ok(!/beforeunload/.test(src), 'merged view does not prompt on leave');
	ok(!/handleCheck|method:\s*'check'/.test(src), 'merged view has no manual check button');
	ok(/method:\s*'save'/.test(src), 'config save uses save (no restart)');
	ok(!/save_apply/.test(src), 'merged view does not use save_apply');
	ok(/form\.DummyValue/.test(src), 'status values use form.DummyValue (same panel as the switch)');
	ok(/sb-panel/.test(src), 'merged view has the open-panel button');
	ok(/panelVisible/.test(src), 'panel button visibility is status driven');
	ok(/ui\.changes\.init\(/.test(src), 'apply resyncs the LuCI change badge');
	ok(/uci\.changes\(/.test(src), 'apply inspects the session change set first');
	ok(/没有需要应用的改动/.test(src), 'apply reports when there is nothing to apply');
	ok(/var\(--surface-inset/.test(src), 'config editor background follows theme');
	ok(/var\(--text-color/.test(src), 'config editor text follows theme');
	ok(!/#f5f5f5/i.test(src), 'config editor has no hard-coded light background');
}

/* --- backend core declares all methods --------------------------- */

{
	const src = fs.readFileSync(path.join(root, 'root', 'usr', 'share', 'ucode', 'luci_app_sing_box.uc'), 'utf8');

	for (const method of EXPECTED_METHODS) {
		const re = new RegExp('\\b' + method + ':\\s*\\{');
		ok(re.test(src), 'core declares method ' + method);
	}
}

/* --- required files and build integration ------------------------ */

for (const rel of [
	'Makefile',
	'root/usr/share/rpcd/ucode/luci.sing-box',
	'root/usr/share/ucode/luci_app_sing_box.uc',
	'htdocs/luci-static/resources/view/sing-box/overview.js',
	'htdocs/luci-static/resources/sing-box/helpers.js'
])
	ok(fs.existsSync(path.join(root, rel)), 'required file exists: ' + rel);

{
	const makefile = fs.readFileSync(path.join(root, 'Makefile'), 'utf8');
	ok(makefile.includes('luci.mk'), 'Makefile includes luci.mk');
	ok(makefile.includes('luci-base'), 'Makefile depends on luci-base');
	ok(makefile.includes('sing-box'), 'Makefile depends on sing-box');
	ok(makefile.includes('rpcd-mod-ucode'), 'Makefile depends on rpcd-mod-ucode');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
