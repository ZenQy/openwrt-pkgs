'use strict';
'require view';
'require form';
'require rpc';
'require poll';
'require uci';
'require ui';
'require sing-box.helpers as helpers';

function escapeHtml(value) {
	return String(value == null ? '' : value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/*
 * Merged sing-box page: live status, the UCI enable switch and the raw config
 * editor.
 *
 * The standard footer (Save / Save & Apply / Reset) is kept, but it only
 * applies to the UCI enable switch. The config editor is deliberately not a
 * form field: it has its own Save button which writes the file without
 * restarting the service.
 */
return view.extend({
	original: '',
	dirty: false,

	callStatus: rpc.declare({
		object: 'luci.sing-box',
		method: 'status',
		expect: { '': {} }
	}),

	callApply: rpc.declare({
		object: 'luci.sing-box',
		method: 'apply',
		expect: { '': {} }
	}),

	callRestart: rpc.declare({
		object: 'luci.sing-box',
		method: 'restart',
		expect: { '': {} }
	}),

	callReadConfig: rpc.declare({
		object: 'luci.sing-box',
		method: 'read_config',
		expect: { '': {} }
	}),

	callFormat: rpc.declare({
		object: 'luci.sing-box',
		method: 'format',
		params: [ 'content' ],
		expect: { '': {} }
	}),

	callSave: rpc.declare({
		object: 'luci.sing-box',
		method: 'save',
		params: [ 'content' ],
		expect: { '': {} }
	}),

	callRestoreBackup: rpc.declare({
		object: 'luci.sing-box',
		method: 'restore_backup',
		expect: { '': {} }
	}),

	load() {
		return Promise.all([
			this.callStatus().catch(function() { return null; }),
			this.callReadConfig().catch(function() { return { ok: false, error: 'unknown' }; })
		]).then(function(replies) {
			return { status: replies[0], config: replies[1] };
		});
	},

	render(data) {
		data = data || {};

		const self = this;
		const status = helpers.statusView(data.status);
		const cfg = data.config || {};

		this.original = cfg.ok ? String(cfg.content || '') : '';
		this.dirty = false;

		const m = new form.Map('sing-box', null, null);

		const s = m.section(form.NamedSection, 'main', 'sing-box');
		s.anonymous = true;

		const oVersion = s.option(form.DummyValue, '_version', _('版本'));
		oVersion.rawhtml = true;
		oVersion.cfgvalue = function() {
			return '<span id="sb-version">' + escapeHtml(status.versionText) + '</span>';
		};

		const oStatus = s.option(form.DummyValue, '_status', _('当前状态'));
		oStatus.rawhtml = true;
		oStatus.cfgvalue = function() {
			return '<span id="sb-running" class="label ' + status.runningClass + '">' +
				escapeHtml(status.runningText) + '</span>';
		};

		const flag = s.option(form.Flag, 'enabled', _('启用'));
		flag.default = '0';
		flag.rmempty = false;

		return m.render().then(function(formNode) {
			const actions = E('div', {
				'class': 'cbi-page-actions',
				'style': 'margin-top:0; margin-bottom:16px; display:flex; gap:8px; flex-wrap:wrap'
			}, [
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'id': 'sb-restart',
					'click': ui.createHandlerFn(self, 'handleRestart')
				}, [ _('重启服务') ]),
				E('button', {
					'class': 'btn cbi-button',
					'id': 'sb-panel',
					'style': status.panelVisible ? '' : 'display:none',
					'click': function(ev) {
						ev.preventDefault();
						self.openPanel();
					}
				}, [ _('打开面板') ])
			]);

			const configBlock = E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('配置') ]),
				E('div', {
					'class': 'cbi-page-actions',
					'style': 'display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px'
				}, [
					self.renderButton(_('格式化'), 'handleFormat', 'cbi-button'),
					self.renderButton(_('保存'), 'handleSaveConfig', 'cbi-button cbi-button-apply'),
					self.renderButton(_('恢复上次备份'), 'handleRestore', 'cbi-button cbi-button-reset'),
					E('span', {
						'id': 'sb-dirty',
						'style': 'display:none; color:var(--danger,#c00); margin-left:auto; align-self:center'
					}, [ _('● 有未保存改动') ])
				]),
				cfg.ok ? '' : self.renderLoadError(cfg),
				E('textarea', {
					'id': 'sb-config',
					'rows': 22,
					'spellcheck': false,
					'wrap': 'off',
					'style': 'width:100%; resize:vertical; box-sizing:border-box; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; line-height:1.5; padding:12px; border:1px solid var(--border-color,#ddd); border-radius:8px; background:var(--surface-inset,#f6f9fc); color:var(--text-color,#333)',
					'input': L.bind(self.handleInput, self)
				}, [ self.original ])
			]);

			poll.add(L.bind(self.refresh, self), 5);

			self.panelUrl = status.panelUrl;

			return E('div', { 'id': 'sb-page' }, [
				E('h2', {}, [ 'sing-box' ]),
				formNode,
				actions,
				E('hr', {
					'style': 'border:0; border-top:1px solid var(--border-color,#ddd); margin:8px 0 16px'
				}),
				configBlock
			]);
		});
	},

	renderButton(label, handler, className) {
		return E('button', {
			'class': 'btn ' + className,
			'click': ui.createHandlerFn(this, handler)
		}, [ label ]);
	},

	renderLoadError(cfg) {
		const described = helpers.describeResult(cfg);

		return E('div', { 'class': 'alert-message warning' }, [
			E('p', {}, [ described.message ])
		]);
	},

	getEditor() {
		return document.getElementById('sb-config');
	},

	getContent() {
		const editor = this.getEditor();
		return editor ? editor.value : '';
	},

	setEditorContent(content) {
		const editor = this.getEditor();
		if (editor)
			editor.value = content;
	},

	updateDirty() {
		this.dirty = helpers.isDirty(this.original, this.getContent());

		const badge = document.getElementById('sb-dirty');
		if (badge)
			badge.style.display = this.dirty ? '' : 'none';
	},

	handleInput() {
		this.updateDirty();
	},

	notifySuccess(message) {
		ui.addTimeLimitedNotification(null, E('p', {}, [ message ]), 3000, 'success');
	},

	notifyFailure(result) {
		const described = helpers.describeResult(result);
		const children = [ E('p', {}, [ described.message || _('操作失败') ]) ];

		if (described.detail)
			children.push(E('pre', {
				'style': 'white-space:pre-wrap; max-height:300px; overflow:auto; margin:6px 0 0'
			}, [ described.detail ]));

		ui.addNotification(null, E('div', {}, children), 'danger');
	},

	notifyError(title, err) {
		ui.addNotification(title,
			E('p', {}, [ String(err && err.message ? err.message : err) ]), 'danger');
	},

	/*
	 * Standard "Save & Apply" for the UCI enable switch: stage + commit with the
	 * rollback protected `uci.apply()` (plain `uci commit` is not granted to the
	 * frontend), then let the backend start/stop the service.
	 */
	handleSaveApply(ev, mode) {
		const self = this;

		return Promise.resolve(this.handleSave(ev)).then(function() {
			/* `uci.apply()` commits the whole session delta, which may include
			 * changes staged on other pages; inspect the session-wide set. */
			return uci.changes();
		}).then(function(changes) {
			if (helpers.changeCount(changes) === 0) {
				ui.addTimeLimitedNotification(null,
					E('p', {}, [ _('没有需要应用的改动') ]), 3000);
				return null;
			}

			return uci.apply(10).then(function() {
				/* uci.apply() commits out of band; resync LuCI's change badge. */
				return ui.changes.init();
			}).then(function() {
				return self.callApply();
			}).then(function(res) {
				if (res && res.ok)
					self.notifySuccess(res.running
						? _('已保存并应用：服务运行中')
						: _('已保存并应用：服务已停止'));
				else
					self.notifyFailure(res);
			});
		}).catch(function(err) {
			self.notifyError(_('应用失败'), err);
		}).then(function() {
			/* Like leaving the page: unsaved config edits are discarded. */
			return Promise.all([ self.refresh(), self.reloadEditor() ]);
		});
	},

	handleRestart() {
		const self = this;

		return this.callRestart().then(function(res) {
			if (res && res.ok)
				self.notifySuccess(_('服务已重启'));
			else
				self.notifyFailure(res);
		}).catch(function(err) {
			self.notifyError(_('重启失败'), err);
		}).then(function() {
			return self.refresh();
		});
	},

	/* Open the sing-box API panel in a new tab when it is reachable. */
	openPanel() {
		if (this.panelUrl)
			window.open(this.panelUrl, '_blank', 'noopener');
	},

	/* Show / hide the panel button and remember its URL from a status reply. */
	updatePanel(status) {
		this.panelUrl = status.panelUrl || null;

		const btn = document.getElementById('sb-panel');
		if (btn)
			btn.style.display = status.panelVisible ? '' : 'none';
	},

	handleFormat() {
		const self = this;

		return this.callFormat(this.getContent()).then(function(res) {
			if (res && res.ok) {
				self.setEditorContent(res.content);
				self.updateDirty();
				self.notifySuccess(_('格式化完成'));
			}
			else {
				self.notifyFailure(res);
			}
		}).catch(function(err) {
			self.notifyError(_('格式化失败'), err);
		});
	},

	/* Write the config file only; there is no restart and no verification. */
	handleSaveConfig() {
		const self = this;
		const content = this.getContent();

		if (!helpers.isDirty(this.original, content)) {
			ui.addTimeLimitedNotification(null,
				E('p', {}, [ _('配置没有变动') ]), 3000);
			return Promise.resolve();
		}

		return this.callSave(content).then(function(res) {
			if (res && res.ok) {
				self.original = content;
				self.updateDirty();
				self.notifySuccess(_('配置已保存，重启服务后生效'));
			}
			else {
				self.notifyFailure(res);
			}
		}).catch(function(err) {
			self.notifyError(_('保存失败'), err);
		});
	},

	handleRestore() {
		ui.showModal(_('恢复上次备份'), [
			E('p', {}, [ _('将用上次备份覆盖当前配置（不会自动重启服务），确定继续？') ]),
			E('div', { 'class': 'button-row' }, [
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.hideModal
				}, [ _('取消') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button cbi-button-negative important',
					'click': ui.createHandlerFn(this, 'handleRestoreConfirm')
				}, [ _('确定恢复') ])
			])
		]);
	},

	handleRestoreConfirm() {
		ui.hideModal();

		const self = this;

		return this.callRestoreBackup().then(function(res) {
			if (res && res.ok) {
				self.notifySuccess(_('已恢复上次备份，重启服务后生效'));
				return self.reloadEditor();
			}

			self.notifyFailure(res);
		}).catch(function(err) {
			self.notifyError(_('恢复失败'), err);
		});
	},

	reloadEditor() {
		const self = this;

		return this.callReadConfig().then(function(res) {
			if (res && res.ok) {
				self.original = String(res.content || '');
				self.setEditorContent(self.original);
				self.updateDirty();
			}
		});
	},

	refresh() {
		if (document.hidden)
			return Promise.resolve();

		const self = this;

		return this.callStatus().then(function(st) {
			const status = helpers.statusView(st);

			const version = document.getElementById('sb-version');
			if (version)
				version.textContent = status.versionText;

			const running = document.getElementById('sb-running');
			if (running) {
				running.textContent = status.runningText;
				running.className = 'label ' + status.runningClass;
			}

			self.updatePanel(status);
		}).catch(function() {
			/* keep the last known state */
			return null;
		});
	}
});
