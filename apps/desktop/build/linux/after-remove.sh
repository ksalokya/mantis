#!/bin/bash
# electron-builder's stock after-remove, plus removing the AppArmor profile from after-install.

if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/usr/bin/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

# Keep the profile on upgrade: .deb passes "upgrade", .rpm passes the number of versions left (1+).
case "$1" in upgrade|failed-upgrade|[1-9]*) exit 0 ;; esac

APPARMOR_PROFILE='/etc/apparmor.d/${executable}'
if [ -f "$APPARMOR_PROFILE" ]; then
    if hash apparmor_parser 2>/dev/null; then
        apparmor_parser --remove "$APPARMOR_PROFILE" 2>/dev/null || true
    fi
    rm -f "$APPARMOR_PROFILE"
fi
