#
# Copyright (C) 2024 OpenWrt.org
#
# This is free software, licensed under the MIT License .
#

include $(TOPDIR)/rules.mk

PKG_NAME:=sing-box-dashboard
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

PKG_SOURCE_PROTO:=git
PKG_SOURCE_URL:=https://github.com/SagerNet/sing-box-dashboard.git
PKG_SOURCE_VERSION:=$(shell git ls-remote $(PKG_SOURCE_URL) refs/heads/gh-pages | cut -f1)
PKG_SOURCE_DATE:=$(shell git log -1 --format=%ci $(PKG_SOURCE_VERSION) 2>/dev/null | cut -d' ' -f1)
PKG_MIRROR_HASH:=skip

PKG_LICENSE:=MIT
PKG_LICENSE_FILES:=LICENSE
PKG_MAINTAINER:=SagerNet <https://github.com/SagerNet>

include $(INCLUDE_DIR)/package.mk

define Package/sing-box-dashboard
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Sing-box Dashboard (Web UI)
  URL:=https://github.com/SagerNet/sing-box-dashboard
  DEPENDS:=
  PKGARCH:=all
endef

define Package/sing-box-dashboard/description
  Web dashboard for sing-box, providing a user-friendly interface
  to manage and monitor sing-box instances.
  This package only contains the static frontend files (HTML/JS/CSS).
  Web server (uhttpd, nginx, lighttpd, etc.) must be configured separately.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)/src
	$(HOST_TAR) -C $(PKG_BUILD_DIR)/src --strip-components=1 -xf $(DL_DIR)/$(PKG_SOURCE)
	$(Build/Patch)
endef

define Build/Compile
	# Pure static files, nothing to compile
endef

define Package/sing-box-dashboard/install
	$(INSTALL_DIR) $(1)/usr/share/sing-box-dashboard
	$(CP) $(PKG_BUILD_DIR)/src/* $(1)/usr/share/sing-box-dashboard/
endef

$(eval $(call BuildPackage,sing-box-dashboard))
