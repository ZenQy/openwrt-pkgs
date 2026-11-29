import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

const source = fs.readFileSync(
	path.join(root, 'htdocs', 'luci-static', 'resources', 'sing-box', 'helpers.js'),
	'utf8'
);

const translate = (s) => s;

/* Minimal stand-in for LuCI's baseclass: modules must return a Class subclass. */
function BaseClass() {}
BaseClass.extend = function(props) {
	function Subclass() {}
	Subclass.prototype = Object.create(BaseClass.prototype);
	Object.assign(Subclass.prototype, props);
	return Subclass;
};

const Helpers = new Function('window', 'document', 'L', 'baseclass', '_', source)(
	globalThis, {}, {}, BaseClass, translate
);
const helpers = new Helpers();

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

function eq(actual, expected, msg) {
	ok(String(actual) === String(expected), msg + ' (got "' + actual + '", want "' + expected + '")');
}

/* --- errorLabel -------------------------------------------------- */

eq(helpers.errorLabel('check_failed'), '配置检查未通过', 'errorLabel check_failed');
eq(helpers.errorLabel('start_failed'), '服务启动失败', 'errorLabel start_failed');
eq(helpers.errorLabel('not_found'), '文件或命令不存在', 'errorLabel not_found');
eq(helpers.errorLabel('made_up'), 'made_up', 'errorLabel falls back to code');
eq(helpers.errorLabel(undefined), '未知错误', 'errorLabel empty');

/* --- statusView -------------------------------------------------- */

{
	const v = helpers.statusView({ version: '1.9.3', running: true, enabled: true });
	eq(v.version, '1.9.3', 'statusView version');
	eq(v.versionText, '1.9.3', 'statusView versionText');
	eq(v.running, true, 'statusView running');
	eq(v.runningText, '运行中', 'statusView runningText');
	eq(v.runningClass, 'success', 'statusView runningClass');
	eq(v.enabled, true, 'statusView enabled');
}

{
	const v = helpers.statusView({ version: null, running: false, enabled: false });
	eq(v.version, null, 'statusView null version');
	eq(v.versionText, '未知', 'statusView unknown version text');
	eq(v.runningText, '未运行', 'statusView stopped text');
	eq(v.runningClass, 'important', 'statusView stopped class');
}

{
	const v = helpers.statusView(null);
	eq(v.versionText, '未知', 'statusView empty reply');
	eq(v.running, false, 'statusView empty running');
}

{
	const v = helpers.statusView({ running: true, panel_port: 9090, lan_ip: '192.168.8.1' });
	eq(v.panelPort, 9090, 'statusView panelPort');
	eq(v.lanIp, '192.168.8.1', 'statusView lanIp');
	eq(v.panelVisible, true, 'statusView panelVisible');
	eq(v.panelUrl, 'http://192.168.8.1:9090', 'statusView panelUrl');
}

{
	const v = helpers.statusView({ running: false, panel_port: 9090, lan_ip: '192.168.8.1' });
	eq(v.panelVisible, false, 'statusView panel hidden when stopped');
	eq(v.panelUrl, null, 'statusView panelUrl null when stopped');
}

{
	const v = helpers.statusView({ running: true, lan_ip: '192.168.8.1' });
	eq(v.panelVisible, false, 'statusView panel hidden without port');
}

{
	const v = helpers.statusView({ running: true, panel_port: 9090 });
	eq(v.panelVisible, false, 'statusView panel hidden without lan ip');
}

{
	const v = helpers.statusView({ running: true, panel_port: '9090', lan_ip: '10.0.0.1' });
	eq(v.panelVisible, true, 'statusView accepts string port');
	eq(v.panelUrl, 'http://10.0.0.1:9090', 'statusView string port url');
}

/* --- isDirty ----------------------------------------------------- */

eq(helpers.isDirty('a', 'a'), false, 'isDirty equal');
eq(helpers.isDirty('a', 'b'), true, 'isDirty changed');
eq(helpers.isDirty('', ''), false, 'isDirty empty');
eq(helpers.isDirty(null, ''), false, 'isDirty null vs empty');
eq(helpers.isDirty('{ }\n', '{}'), true, 'isDirty whitespace');

/* --- changeCount ----------------------------------------------- */

eq(helpers.changeCount(null), 0, 'changeCount null');
eq(helpers.changeCount({}), 0, 'changeCount empty');
eq(helpers.changeCount({ 'sing-box': [ [ 'set', 'main', 'enabled', '1' ] ] }), 1, 'changeCount one');
eq(helpers.changeCount({
	'sing-box': [ [ 'set', 'main', 'enabled', '1' ] ],
	'network': [ [ 'set', 'lan', 'ipaddr', '1.2.3.4' ], [ 'set', 'lan', 'netmask', '255.255.255.0' ] ]
}), 3, 'changeCount multiple configs');

/* --- describeResult ---------------------------------------------- */

{
	const r = helpers.describeResult({ ok: true });
	eq(r.ok, true, 'describeResult success ok');
	eq(r.title, '操作成功', 'describeResult success title');
}

{
	const r = helpers.describeResult({ ok: false, error: 'check_failed', msg: '配置检查未通过', output: 'bad json' });
	eq(r.ok, false, 'describeResult failure ok');
	eq(r.title, '操作失败', 'describeResult failure title');
	eq(r.message, '配置检查未通过', 'describeResult failure message');
	eq(r.detail, 'bad json', 'describeResult failure detail');
}

{
	const r = helpers.describeResult({ ok: false, error: 'unknown' });
	eq(r.message, '未知错误', 'describeResult default message from label');
}

{
	const r = helpers.describeResult({ ok: false, message: 'rpc boom' });
	eq(r.message, 'rpc boom', 'describeResult picks up error message');
}

{
	const r = helpers.describeResult({ ok: false, error: 'start_failed', output: 'restart out', check_output: 'check out' });
	eq(r.detail.indexOf('check out'), 0, 'describeResult prepends check output');
	ok(r.detail.indexOf('restart out') > 0, 'describeResult keeps restart output');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
