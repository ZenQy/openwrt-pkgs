'use strict';
'require baseclass';

/*
 * luci-app-sing-box · frontend helpers
 *
 * Pure presentation / state helpers shared by the sing-box view.
 * They are intentionally free of DOM and LuCI runtime dependencies so they can
 * be unit tested with plain Node.js (see tests/frontend/test_helpers.mjs).
 *
 * `_()` is the LuCI translation function provided by the runtime; in tests a
 * passthrough implementation is injected.
 */

const ERROR_LABELS = {
	not_found: _('文件或命令不存在'),
	permission: _('权限不足'),
	timeout: _('命令执行超时'),
	check_failed: _('配置检查未通过'),
	start_failed: _('服务启动失败'),
	invalid_input: _('输入内容不合法'),
	unknown: _('未知错误')
};

function toText(value) {
	return (value === null || value === undefined) ? '' : String(value);
}

function errorLabel(error) {
	return ERROR_LABELS[error] || toText(error) || _('未知错误');
}

/* Normalize a backend reply into {ok, title, message, detail}. */
function describeResult(result) {
	result = result || {};

	if (result.ok)
		return { ok: true, title: _('操作成功'), message: '', detail: '' };

	let detail = toText(result.output);

	if (result.check_output && result.check_output !== detail)
		detail = result.check_output + (detail ? '\n' + detail : '');

	return {
		ok: false,
		title: _('操作失败'),
		message: toText(result.msg) || toText(result.message) || errorLabel(result.error),
		detail: detail
	};
}

return baseclass.extend({
	ERROR_LABELS: ERROR_LABELS,
	errorLabel: errorLabel,
	describeResult: describeResult,

	/* Count the total number of staged UCI change records. */
	changeCount(changes) {
		let n = 0;

		changes = changes || {};

		for (const config in changes)
			if (Object.prototype.hasOwnProperty.call(changes, config) && Array.isArray(changes[config]))
				n += changes[config].length;

		return n;
	},

	/* Map a `status` reply into display friendly fields. */
	statusView(status) {
		status = status || {};

		const version = toText(status.version);
		const running = status.running === true;
		const enabled = status.enabled === true;

		const rawPort = status.panel_port;
		const port = (typeof(rawPort) === 'number') ? rawPort : parseInt(rawPort, 10);
		const panelPort = (isFinite(port) && port > 0 && port < 65536) ? port : null;
		const lanIp = toText(status.lan_ip) || null;
		const panelVisible = running && panelPort !== null && lanIp !== null;

		return {
			version: version || null,
			versionText: version || _('未知'),
			running: running,
			runningText: running ? _('运行中') : _('未运行'),
			runningClass: running ? 'success' : 'important',
			enabled: enabled,
			panelPort: panelPort,
			lanIp: lanIp,
			panelVisible: panelVisible,
			panelUrl: panelVisible ? ('http://' + lanIp + ':' + panelPort) : null
		};
	},

	/* Is the editor content different from the last loaded/saved content? */
	isDirty(original, current) {
		return toText(original) !== toText(current);
	}
});
