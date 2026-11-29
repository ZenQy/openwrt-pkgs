#
# Copyright (C) 2024 OpenWrt.org
#
# This is free software, licensed under the MIT License .
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-sing-box
PKG_VERSION:=1.0.0
PKG_RELEASE:=7
PKG_LICENSE:=MIT

LUCI_TITLE:=LuCI app for sing-box
LUCI_DESCRIPTION:=View sing-box status and edit/apply /etc/sing-box/config.json safely
LUCI_DEPENDS:=+luci-base +sing-box +rpcd-mod-ucode
LUCI_PKGARCH:=all
LUCI_MAINTAINER:=luci-app-sing-box contributors

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
