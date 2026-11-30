include $(TOPDIR)/rules.mk

PKG_NAME:=mcis
PKG_VERSION:=0.2.4
PKG_RELEASE:=1

# Map OpenWrt ARCH to release file suffix
ARCH_SUFFIX_x86_64:=amd64
ARCH_SUFFIX_aarch64:=arm64
ARCH_SUFFIX:=$(ARCH_SUFFIX_$(ARCH))

PKG_SOURCE:=$(PKG_NAME)-v$(PKG_VERSION)-linux-$(ARCH_SUFFIX).tar.gz
PKG_SOURCE_URL:=https://github.com/Leo-Mu/montecarlo-ip-searcher/releases/download/v$(PKG_VERSION)/
# PKG_SOURCE_URL:=https://github.com/Leo-Mu/montecarlo-ip-searcher/releases/latest/download/
PKG_HASH:=skip

PKG_LICENSE:=MIT
PKG_LICENSE_FILES:=LICENSE

PKG_MAINTAINER:=Leo-Mu <mutou.leo.wood@outlook.com>

include $(INCLUDE_DIR)/package.mk

define Package/mcis
	SECTION:=net
	CATEGORY:=Network
	TITLE:=Monte Carlo IP Searcher
	URL:=https://github.com/Leo-Mu/montecarlo-ip-searcher
	DEPENDS:=@(aarch64||x86_64)
endef

define Package/mcis/description
	Monte Carlo IP Searcher (mcis) is a tool for searching IP addresses
	using Monte Carlo method. This package provides pre-built binaries
	for aarch64 and x86_64 architectures.
endef

define Build/Prepare
	$(call Build/Prepare/Default)
	# Extract the tarball
	tar -xzf $(DL_DIR)/$(PKG_SOURCE) -C $(PKG_BUILD_DIR)
endef

define Build/Compile
	# Pre-built binary, nothing to compile
endef

define Package/mcis/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_DIR) $(1)/etc/mcis

	# Install main binary
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/mcis $(1)/usr/bin/mcis

	# Install CIDR files
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/ipv4cidr.txt $(1)/etc/mcis/
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/ipv6cidr.txt $(1)/etc/mcis/

	# Install wrapper scripts
	$(INSTALL_BIN) ./files/usr/bin/mcis-4 $(1)/usr/bin/mcis-4
	$(INSTALL_BIN) ./files/usr/bin/mcis-6 $(1)/usr/bin/mcis-6
endef

$(eval $(call BuildPackage,mcis))
