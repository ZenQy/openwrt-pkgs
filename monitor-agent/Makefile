include $(TOPDIR)/rules.mk

PKG_NAME:=monitor-agent
PKG_VERSION:=1.3.0
PKG_RELEASE:=1

PKG_SOURCE:=monitor-agent-$(ARCH)-unknown-linux-musl
PKG_SOURCE_URL:=https://github.com/monitor-probe/agent/releases/download/v$(PKG_VERSION)/
# PKG_SOURCE_URL:=https://github.com/monitor-probe/agent/releases/latest/download/
PKG_HASH:=skip

PKG_LICENSE:=MIT
PKG_LICENSE_FILES:=LICENSE

include $(INCLUDE_DIR)/package.mk

define Package/monitor-agent
	SECTION:=net
	CATEGORY:=Network
	TITLE:=Monitor Agent for OpenWrt
	URL:=https://github.com/monitor-probe/agent
	DEPENDS:=@(aarch64||x86_64)
endef

define Package/monitor-agent/description
	Monitor Agent is a monitoring probe agent for OpenWrt.
	It connects to a monitoring server to report system metrics.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	# The binary is already downloaded to $(DL_DIR)/$(PKG_SOURCE)
	cp $(DL_DIR)/$(PKG_SOURCE) $(PKG_BUILD_DIR)/monitor-agent
	chmod +x $(PKG_BUILD_DIR)/monitor-agent
endef

define Build/Compile
	# No compilation needed, using pre-built binaries
endef

define Package/monitor-agent/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_DIR) $(1)/etc/monitor-agent
	$(INSTALL_DIR) $(1)/etc/init.d

	# Install binary
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/monitor-agent $(1)/usr/bin/monitor-agent

	# Install config example
	$(INSTALL_CONF) ./files/etc/monitor-agent/config $(1)/etc/monitor-agent/config

	# Install init script
	$(INSTALL_BIN) ./files/etc/init.d/monitor-agent $(1)/etc/init.d/monitor-agent
endef

$(eval $(call BuildPackage,monitor-agent))
