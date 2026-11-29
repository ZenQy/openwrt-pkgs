/*
 * LuCI module-contract tests.
 *
 * LuCI loads every `L.require()`ed file as a module whose factory MUST return a
 * Class subclass (`baseclass.extend(...)` / `view.extend(...)`). Returning a
 * plain object produces the runtime error:
 *
 *   TypeError: "<name>" factory yields invalid constructor
 *
 * These tests reproduce LuCI's loader logic (the `'require ...'` directive
 * scanner and the `Class.isSubclass()` check) and assert that every JavaScript
 * file shipped by the package honours the contract.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const resources = path.join(root, 'htdocs', 'luci-static', 'resources');

/* LuCI exposes the translation helper as a global. */
globalThis._ = (s) => s;

/*
 * Minimal but faithful stand-in for LuCI's baseclass. The important contract
 * for these tests is that `extend()` returns a *function* whose prototype
 * inherits from the base class, and that `isSubclass()` only accepts such
 * functions -- exactly like LuCI itself.
 */
function Class() {}
Class.prototype.super = function() {};
Class.extend = function(properties) {
	function Subclass() {
		if (Object.getPrototypeOf(this).hasOwnProperty('__init__'))
			this.__init__.apply(this, arguments);
		else
			this.super('__init__', arguments);
	}
	Subclass.prototype = Object.create(this.prototype);
	for (const key of Object.keys(properties || {}))
		Subclass.prototype[key] = properties[key];
	Subclass.prototype.constructor = Subclass;
	Subclass.displayName = (properties && properties.__name__) || 'AnonymousClass';
	Object.assign(Subclass, this);
	return Subclass;
};
Class.isSubclass = function(value) {
	return typeof value === 'function' && value.prototype instanceof this;
};

/* `view` is a Class subclass in LuCI. */
const view = Class.extend({ __name__: 'LuCI.view' });

/* Instances of the shared helper module, filled in before the views load. */
let helpersInstance = null;

/* Stubs for the LuCI runtime modules the views depend on. */
const rpc = { declare: () => () => Promise.resolve({}) };
const poll = { add: () => {} };
const ui = {};
const uci = Class.extend({ __name__: 'LuCI.uci' });
const form = Class.extend({ __name__: 'LuCI.form' });
form.Map = Class.extend({ __name__: 'LuCI.form.Map' });
form.NamedSection = Class.extend({ __name__: 'LuCI.form.NamedSection' });
form.Flag = Class.extend({ __name__: 'LuCI.form.Flag' });
form.DummyValue = Class.extend({ __name__: 'LuCI.form.DummyValue' });

function resolveDep(name) {
	switch (name) {
	case 'baseclass': return Class;
	case 'view': return view;
	case 'rpc': return rpc;
	case 'poll': return poll;
	case 'ui': return ui;
	case 'uci': return uci;
	case 'form': return form;
	case 'sing-box.helpers': return helpersInstance;
	default: throw new Error('unexpected dependency: ' + name);
	}
}

/* Reproduce LuCI's compileClass() directive scanning and factory evaluation. */
const requirematch = /^require[ \t]+(\S+)(?:[ \t]+as[ \t]+([a-zA-Z_]\S*))?$/;
const strictmatch = /^use[ \t]+strict$/;

function compileModule(name, source) {
	const depends = [];
	let args = '';

	for (let i = 0, off = -1, prev = -1, quote = -1, comment = -1, esc = false; i < source.length; i++) {
		const chr = source.charCodeAt(i);
		if (esc) esc = false;
		else if (comment != -1) { if ((comment == 47 && chr == 10) || (comment == 42 && prev == 42 && chr == 47)) comment = -1; }
		else if ((chr == 42 || chr == 47) && prev == 47) comment = chr;
		else if (chr == 92) esc = true;
		else if (chr == quote) {
			const s = source.substring(off, i), m = requirematch.exec(s);
			if (m) {
				const dep = m[1], as = m[2] || dep.replace(/[^a-zA-Z0-9_]/g, '_');
				depends.push(dep);
				args += ', ' + as;
			}
			else if (!strictmatch.exec(s)) {
				break;
			}
			off = -1;
			quote = -1;
		}
		else if (quote == -1 && (chr == 34 || chr == 39)) {
			off = i + 1;
			quote = chr;
		}
		prev = chr;
	}

	const instances = depends.map(resolveDep);
	const factory = new Function('window', 'document', 'L' + args, source);
	const klass = factory.apply(factory, [globalThis, {}, {}].concat(instances));
	return { depends, klass };
}

let passed = 0;
let failed = 0;

function ok(cond, msg) {
	if (cond) passed++;
	else { failed++; console.log('  FAIL: ' + msg); }
}

/* The shared helper module must load first so views can require it. */
{
	const source = fs.readFileSync(path.join(resources, 'sing-box', 'helpers.js'), 'utf8');
	const mod = compileModule('sing-box.helpers', source);

	ok(mod.depends.includes('baseclass'), 'helpers requires baseclass');
	ok(Class.isSubclass(mod.klass), 'sing-box/helpers.js yields a Class subclass (not a plain object)');
	try { helpersInstance = Class.isSubclass(mod.klass) ? new mod.klass() : {}; } catch (e) { helpersInstance = {}; }
	ok(typeof helpersInstance.statusView === 'function', 'helpers instance exposes statusView()');
}

/* Every view module must also yield a Class subclass. */
for (const rel of ['view/sing-box/overview.js']) {
	const source = fs.readFileSync(path.join(resources, rel), 'utf8');
	const mod = compileModule(rel, source);

	ok(mod.depends.includes('view'), rel + ' requires view');
	ok(mod.depends.includes('sing-box.helpers'), rel + ' requires sing-box.helpers');
	ok(Class.isSubclass(mod.klass), rel + ' yields a Class subclass (not a plain object)');

	let instance = null;
	try { instance = new mod.klass(); } catch (e) { instance = null; }
	ok(instance && typeof instance === 'object', rel + ' can be instantiated');

	/* LuCI's `expect` is a template that drills into its first key. Only the
	 * `{ '': {} }` form returns the whole reply object; anything like
	 * `expect: { ok: false }` silently reduces the reply to a single field.
	 * `reject: true` declarations intentionally have no `expect`. Comments are
	 * stripped first so example snippets don't confuse the scan. */
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	const blockRe = /rpc\.declare\(\{([\s\S]*?)\}\)/g;
	let declares = 0, compliant = 0, b;

	while ((b = blockRe.exec(code)) !== null) {
		declares++;
		if (/expect:\s*\{\s*'':\s*\{\s*\}\s*\}/.test(b[1]) || /reject:\s*true/.test(b[1]))
			compliant++;
	}

	ok(declares > 0, rel + ' declares RPC methods');
	ok(declares === compliant, rel + ' uses `expect: { \'\': {} }` (or reject:true) on every rpc.declare (' + compliant + '/' + declares + ')');
	ok(!/expect\s*:\s*\{\s*['"]?[A-Za-z_]/.test(code),
		rel + ' has no field-keyed `expect` template');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
